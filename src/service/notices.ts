// Telling the owner that an order waits for them, through a program of their own.
//
// The machine's owner names it once (`vigivela setup --notify <name>`: `vigivela-notify-<name>` on the service's PATH).
// While one is named the service looks at every open order every few seconds and runs the program once for each wait: a
// wait can begin in many places, also without a change of the order, and a list of them would miss the next one.
//
// The program may send what it gets off the machine. So it is told only what the service itself says: nothing that an
// executor or the request wrote. Nothing follows from it for the order either.
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import type { OrderState, PendingDecision } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { testTimes } from '../core/test-times.ts';
import { notifyProgram } from '../core/words.ts';
import { findProgram } from '../engine/wall.ts';
import { isRunning, startChild, stopGroup, type ProcessRecord } from '../executor/process.ts';
import { transaction, type Database } from '../store/database.ts';
import { latestMachineSettings } from '../store/machine.ts';
import { endNotice, hasNotice, insertNotice, listOpenNotices, setNoticeProcess, type NoticeOutcome } from '../store/notices.ts';
import { NO_ERROR_SINK, type ErrorSink } from '../store/journal.ts';
import { getOrderById, listOpenOrderIds } from '../store/orders.ts';
import { getProjectById } from '../store/projects.ts';
import { ordersWaiting, ownerWaitOf, type NoticeKeeper, type OwnerWait, type StatusContext } from './handlers.ts';

const LOOK_EVERY_MS = 5_000;
const LIMIT_MS = 15_000;

export interface NoticeTimes {
  lookEveryMs: number;
  // How long the owner's program may run, in a trial too.
  limitMs: number;
}

// The product's times, or those a drill set (src/core/test-times.ts).
export function noticeTimes(env: NodeJS.ProcessEnv): NoticeTimes {
  const set = testTimes(env);
  return { lookEveryMs: set.notice_look_ms ?? LOOK_EVERY_MS, limitMs: set.notice_limit_ms ?? LIMIT_MS };
}

// What the program reads on its standard input: one JSON object. For a trial, everything that names an order is null.
export interface Notice {
  schemaVersion: 1;
  event: 'order_waits' | 'trial';
  orderId: string | null;
  // The name of the project's directory, not its path.
  project: string | null;
  state: OrderState | null;
  decision: PendingDecision['kind'] | null;
  // The command that shows the order. Never one that decides: what is decided has to be read first.
  command: string | null;
  text: string;
}

const TRIAL: Notice = {
  schemaVersion: 1,
  event: 'trial',
  orderId: null,
  project: null,
  state: null,
  decision: null,
  command: null,
  text: 'A trial from Vigivela: this is how you will be told when an order waits for you.',
};

// The same for a result that goes to a remote, by the cause of the wait (requestWait).
const TAKE_IN: Record<string, string> = {
  request_open: 'its result passed, and its request is ready for you to merge',
  request_to_open: 'its result passed and its branch is sent: its request is ready for you to open',
  push_needs_login: 'its result passed, and sending it needs your login',
  push_refused: 'its result passed, but its branch was not let in at the remote',
  secret_found: 'its result passed, but it may hold a secret, so it was not sent',
  request_clash: 'its request clashes with what has changed in the main line',
  request_gone: 'the branch of its request is gone at the remote, and it was not seen merged',
};

// Why the order waits, for each kind of decision and for the waits that have none.
function whyItWaits(state: OrderState, decision: PendingDecision['kind'] | null, cause: string | null): string {
  switch (decision) {
    case 'answer_question':
      return 'it has a question for you';
    case 'approve_revision':
      return 'its work order is ready for you to read and approve';
    case 'approve_change':
      return 'a change to what was agreed is proposed';
    case 'judge_criteria':
      return 'its result is ready for you to judge';
    case 'take_in':
      return (cause === null ? undefined : TAKE_IN[cause]) ?? 'its result passed and is ready for you to take in';
    case 'resolve_block':
      if (state === 'waiting_for_executor') return 'the AI that works it is not available';
      if (state === 'waiting_for_retry') return 'a call failed, and the next try is up to you';
      return 'it is blocked, and only you can take it further';
    case null:
      if (cause === 'series_look') return 'its series is done up to here, and you wanted to look at it before it goes on';
      if (cause === 'series_held') return 'an order of its series ended without a result, and nothing after it begins before you say so';
      if (cause === 'executor_not_authorized') return 'it was approved for another AI than the one chosen now';
      return 'no AI is chosen to work on it';
  }
}

export function noticeOf(order: OwnerWait, root: string): Notice {
  // A directory's name may hold anything but "/": what would end the line or move the cursor is taken out.
  const project = basename(root).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '') || 'a project';
  const command = `vigivela status ${order.orderId}`;
  return {
    schemaVersion: 1,
    event: 'order_waits',
    orderId: order.orderId,
    project,
    state: order.state,
    decision: order.decision,
    command,
    text: `An order in ${project} waits for you: ${whyItWaits(order.state, order.decision, order.cause)}. See it with: ${command}`,
  };
}

// How a run of the program ended; `why` is for a message and the log, and repeats nothing the program printed.
type Run = { outcome: 'sent' } | { outcome: Exclude<NoticeOutcome, 'sent' | 'not_told'>; why: string };

// Run the program once. It has ended when nothing it started is left, so that a program that hands its work to
// another process and ends is not taken for done while that goes on.
async function run(name: string, notice: Notice, env: NodeJS.ProcessEnv, limitMs: number, stop: AbortSignal, now: string, started?: (record: ProcessRecord) => void): Promise<Run> {
  const command = notifyProgram(name);
  const found = findProgram(command, env.PATH);
  if (found === null) return { outcome: 'failed', why: `the program "${command}" is not on the PATH of the service` };
  if (stop.aborted) return { outcome: 'cut_short', why: 'the service stops' };
  let child;
  try {
    // What it prints is read, so that it is not held up, and dropped: it may hold a secret of the owner's.
    child = startChild([found], { cwd: tmpdir(), env, stdin: `${JSON.stringify(notice)}\n`, onOutput: () => {}, label: command }, now);
  } catch {
    return { outcome: 'failed', why: `"${command}" could not be started` };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onStop: (() => void) | undefined;
  const cut = new Promise<'timed_out' | 'cut_short'>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), limitMs);
    onStop = () => resolve('cut_short');
    stop.addEventListener('abort', onStop, { once: true });
  });
  let over = false;
  const done = (async () => {
    const exit = await child.ended;
    while (!over && isRunning(child.record)) await new Promise((resolve) => setTimeout(resolve, 100));
    return exit;
  })();
  try {
    started?.(child.record);
    const first = await Promise.race([done, cut]);
    if (first === 'timed_out') return { outcome: 'timed_out', why: `"${command}", or a process it started, was still running after ${limitMs / 1000} seconds` };
    if (first === 'cut_short') return { outcome: 'cut_short', why: 'the service stopped while it ran' };
    if (first.code === 0) return { outcome: 'sent' };
    return { outcome: 'failed', why: `"${command}" ended with ${first.code === null ? `the signal ${first.signal ?? 'unknown'}` : `the exit code ${first.code}`}` };
  } finally {
    over = true;
    clearTimeout(timer);
    if (onStop) stop.removeEventListener('abort', onStop);
    await stopGroup(child.record);
    child.release();
  }
}

// What a service that died left: its program is stopped, and that wait is not told again.
export async function settleNotices(db: Database, now: () => string): Promise<void> {
  for (const open of listOpenNotices(db)) {
    if (open.process !== null) await stopGroup(open.process);
    endNotice(db, open.noticeId, 'cut_short', now());
  }
}

export class Notifier implements NoticeKeeper {
  private readonly ctx: StatusContext;
  private readonly env: NodeJS.ProcessEnv;
  private readonly log: (message: string) => void;
  private readonly times: NoticeTimes;
  private readonly stopping = new AbortController();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private looking: Promise<void> = Promise.resolve();
  // The last run that was asked for, so that the next one begins when it has ended: a program is never run twice at once.
  private last: Promise<unknown> = Promise.resolve();
  // The last failure of a look itself, so that one that stays is logged once and not every few seconds.
  private lastFailure: string | null = null;
  // Where a notice that failed is told besides the log: the journal's keeper.
  private readonly errors: ErrorSink;

  constructor(ctx: StatusContext, env: NodeJS.ProcessEnv, log: (message: string) => void, errors: ErrorSink = NO_ERROR_SINK) {
    this.ctx = ctx;
    this.env = env;
    this.log = log;
    this.times = noticeTimes(env);
    this.errors = errors;
  }

  start(): void {
    if (this.stopping.signal.aborted) return;
    this.looking = this.look().finally(() => {
      if (!this.stopping.signal.aborted) this.timer = setTimeout(() => this.start(), this.times.lookEveryMs);
    });
  }

  // A program that runs is stopped with what it started; resolves when none is left.
  async stop(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.timer);
    await Promise.allSettled([this.looking, this.last]);
  }

  // Run a program before it is named. Throws when it does not work, with the reason.
  async tryOut(name: string): Promise<void> {
    const ended = await this.inTurn(() => {
      const noticeId = insertNotice(this.ctx.db, { order: null, program: name, at: this.ctx.now(), outcome: null });
      return this.recorded(noticeId, name, TRIAL);
    });
    if (ended.outcome === 'sent') return;
    throw new VigivelaError('notify_failed', `The trial did not go through: ${ended.why}. What was set before is kept.`, { outcome: ended.outcome });
  }

  // Call inside the transaction that names a program where none was: the waits that are there already are not told.
  leaveOut(name: string): void {
    for (const row of ordersWaiting(this.ctx)) {
      if (!hasNotice(this.ctx.db, row.orderId, row.stateVersion)) insertNotice(this.ctx.db, { order: row, program: name, at: this.ctx.now(), outcome: 'not_told' });
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work);
    // What a run raises is its caller's; the next one begins all the same.
    this.last = mine.catch(() => {});
    return mine;
  }

  // Run the program of a record that has begun, and end the record.
  private async recorded(noticeId: number, name: string, notice: Notice): Promise<Run> {
    const { db, now } = this.ctx;
    let ended: Run = { outcome: 'failed', why: 'an error of the service' };
    try {
      ended = await run(name, notice, this.env, this.times.limitMs, this.stopping.signal, now(), (record) => setNoticeProcess(db, noticeId, record));
    } finally {
      endNotice(db, noticeId, ended.outcome, now());
    }
    return ended;
  }

  // Every wait that has no record yet, one after another. Raises no error: nothing would catch it.
  private async look(): Promise<void> {
    try {
      if (latestMachineSettings(this.ctx.db)?.notify == null) return;
      for (const orderId of listOpenOrderIds(this.ctx.db)) {
        await this.inTurn(() => this.tell(orderId));
        if (this.stopping.signal.aborted) return;
      }
      this.lastFailure = null;
    } catch (error) {
      const failure = (error as Error).message;
      if (failure !== this.lastFailure) this.log(`notices: the orders could not be looked at: ${failure}`);
      this.lastFailure = failure;
      // Every time: the journal counts the same failure and writes it once an hour.
      this.errors.failed({ kind: 'error.notice', place: 'notices: look', error });
    }
  }

  private async tell(orderId: string): Promise<void> {
    const { db, now } = this.ctx;
    // Nothing is begun while the service stops: the wait has no record then, and the next start tells it.
    if (this.stopping.signal.aborted) return;
    // Read at its turn: the program may have been changed, and the order decided, while another was told.
    const begun = transaction(db, () => {
      const name = latestMachineSettings(db)?.notify ?? null;
      const row = getOrderById(db, orderId);
      const wait = row ? ownerWaitOf(this.ctx, row) : null;
      const root = row ? getProjectById(db, row.projectId)?.root : undefined;
      if (name === null || !row || wait === null || root === undefined || hasNotice(db, orderId, row.stateVersion)) return null;
      // Recorded before it runs, so that no restart can tell it twice.
      return { name, noticeId: insertNotice(db, { order: row, program: name, at: now(), outcome: null }), notice: noticeOf(wait, root) };
    });
    if (begun === null) return;
    const ended = await this.recorded(begun.noticeId, begun.name, begun.notice);
    this.log(`notice: order ${orderId} waits for its owner: ${ended.outcome === 'sent' ? `told through ${notifyProgram(begun.name)}` : `not told: ${ended.why}`}`);
    // A notice cut short by the service's stop is told at the next start: it did not fail.
    if (ended.outcome === 'failed' || ended.outcome === 'timed_out') {
      this.errors.failed({
        kind: 'error.notice',
        place: `notice: order ${orderId}`,
        error: `The owner was not told that the order waits: ${ended.why}.`,
        code: ended.outcome,
        orderId,
        payload: { noticeId: begun.noticeId, program: notifyProgram(begun.name), outcome: ended.outcome, reason: ended.why },
      });
    }
  }
}
