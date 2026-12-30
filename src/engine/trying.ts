// Trying the commands that were found to look like a project's checks (project/find-checks.ts), once the owner said yes to
// the list: one after another, behind the same wall as a check, in a tree made as an order's is. A command sees the files
// read-only first and then, if it did not pass, a copy it may write to. End-to-end tests have the copy at once, since they
// all leave something beside them; they run outside the wall only where the owner said yes to that very command. What came
// of it is here until the next trying, and is kept (`keep`). The owner's own command line writes and accepts what passed; for the page `save` does.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ChecksTried, type FailedTry, type FoundCheck, type StalePackages, type TriedCheck } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId, type ProjectId } from '../core/ids.ts';
import type { ProcessRecord } from '../executor/process.ts';
import type { CommandResult } from './command.ts';
import { testsSeen } from './tests-seen.ts';
import { lastLines, whyFailed, whyFailedOutside, type Machine } from './why-failed.ts';

export const TRY_LIMIT_SECONDS = 600;
// Outside the wall: such tests start servers and a browser, and take their time in a large project.
export const TRY_OUTSIDE_LIMIT_SECONDS = 3600;
// The command line asks several times a second. One that is gone (a closed terminal) stops asking.
const UNASKED_MS = 60_000;

export interface TryAsk {
  projectId: ProjectId;
  commands: readonly FoundCheck[];
  machine: Machine;
  // Makes those that passed the project's checks, and gives their names. The trying goes on with nobody asking then.
  save?: (tried: ChecksTried) => string[];
}

// A command that takes longer is not run a second time to save some seconds of each later start.
const SECONDS_TO_REPEAT = 60;

export interface TryDeps {
  // Make the place the commands run in; `tryId` names it.
  place: (tryId: string, signal: AbortSignal) => Promise<TryPlace>;
  now: () => string;
  log: (message: string) => void;
  // Keeps what came of it, also where it broke off; not called for one that was stopped.
  keep?: (tried: ChecksTried) => void;
  // The wall lists the ports a system picks at random, which takes time at each start.
  portsCost?: boolean;
  limitMs?: number;
  outsideLimitMs?: number;
  unaskedMs?: number;
}

export interface TryPlace {
  // Null when it was stopped before the command began.
  run: (command: readonly string[], options: { writes: boolean; ports: boolean; timeoutMs: number; startedAt: string; onStart: (record: ProcessRecord) => void }) => Promise<CommandResult | null>;
  // The same outside the wall, in a copy for this run alone.
  outside: (command: readonly string[], options: { timeoutMs: number; startedAt: string; onStart: (record: ProcessRecord) => void }) => Promise<CommandResult | null>;
  stale: StalePackages | null;
  // Where the process of the command is put on record, for a service that starts after this one was killed.
  dir: string;
  root: string;
  drop: () => Promise<unknown>;
}

interface Job {
  state: ChecksTried;
  controller: AbortController;
  done: Promise<void>;
  askedAt: number;
}

export class CheckTrying {
  // By project: the one that runs, or the last.
  private readonly jobs = new Map<string, Job>();

  // `onStart` runs before anything does; where it throws, nothing is tried.
  begin(ask: TryAsk, deps: TryDeps, onStart?: (tryId: string) => void): ChecksTried {
    if (this.jobs.get(ask.projectId)?.state.endedAt === null) throw new VigivelaError('claim_conflict', 'The checks of this project are being tried already. Try again when that has ended.');
    const job: Job = {
      state: { schemaVersion: SCHEMA_VERSION, projectId: ask.projectId, tryId: newId('try'), startedAt: deps.now(), endedAt: null, now: null, results: [], problem: null },
      controller: new AbortController(),
      done: Promise.resolve(),
      askedAt: Date.now(),
    };
    onStart?.(job.state.tryId);
    this.jobs.set(ask.projectId, job);
    const unasked = deps.unaskedMs ?? UNASKED_MS;
    const watch = setInterval(() => {
      if (!ask.save && Date.now() - job.askedAt > unasked) job.controller.abort();
    }, unasked / 4);
    job.done = this.work(job, ask, deps)
      .then(() => {
        if (!ask.save || job.controller.signal.aborted) return;
        job.state.saved = job.state.results.some((r) => r.passed) ? ask.save(structuredClone(job.state)) : [];
      })
      .catch((error: unknown) => {
        job.state.problem = (error as Error).message;
        deps.log(`trying checks ${job.state.tryId}: ${(error as Error).stack ?? String(error)}`);
      })
      .finally(() => {
        clearInterval(watch);
        if (job.controller.signal.aborted) job.state.problem ??= 'It was stopped.';
        job.state.now = null;
        job.state.endedAt = deps.now();
        if (job.controller.signal.aborted) return;
        try {
          deps.keep?.(structuredClone(job.state));
        } catch (error) {
          deps.log(`trying checks ${job.state.tryId}: what came of it could not be kept: ${(error as Error).message}`);
        }
      });
    return structuredClone(job.state);
  }

  show(projectId: ProjectId, tryId: string): ChecksTried {
    const job = this.job(projectId, tryId);
    job.askedAt = Date.now();
    return structuredClone(job.state);
  }

  // Ends once nothing of it runs and its place is gone.
  async stop(projectId: ProjectId, tryId: string): Promise<ChecksTried> {
    const job = this.job(projectId, tryId);
    job.controller.abort();
    await job.done;
    return structuredClone(job.state);
  }

  // The project is being removed.
  async leave(projectId: ProjectId): Promise<void> {
    const job = this.jobs.get(projectId);
    job?.controller.abort();
    await job?.done;
    this.jobs.delete(projectId);
  }

  async stopAll(): Promise<void> {
    for (const job of this.jobs.values()) job.controller.abort();
    await Promise.allSettled([...this.jobs.values()].map((job) => job.done));
  }

  private job(projectId: ProjectId, tryId: string): Job {
    const job = this.jobs.get(projectId);
    if (job?.state.tryId !== tryId) throw new VigivelaError('invalid_request', 'The service does not know this trying: it was started again since. Nothing was saved. Try again: vigivela checks find.');
    return job;
  }

  private async work({ state, controller: { signal } }: Job, ask: TryAsk, deps: TryDeps): Promise<void> {
    const place = await deps.place(state.tryId, signal);
    try {
      for (const turn of [1, 2, 3]) {
        // Decided before the turn, so that every part of a kind is tried where the whole did not pass.
        const passed = new Set(state.results.filter((r) => r.passed).map((r) => r.kind));
        for (const command of ask.commands) {
          if (command.turn !== turn || (turn > 1 && passed.has(command.kind))) continue;
          // Where all of the end-to-end tests did not pass behind the wall, a part of them is not tried there either: the
          // owner is asked first whether they may run outside.
          if (turn > 1 && command.kind === 'e2e' && !command.outside && ask.commands.some((c) => c.kind === 'e2e' && c.turn === 1)) continue;
          if (signal.aborted) return;
          state.now = command.name;
          const tried = await this.tryOne(command, place, ask, deps);
          if (tried === null || signal.aborted) return;
          state.results.push(tried);
        }
      }
    } finally {
      state.now = null;
      await place.drop();
    }
  }

  private async tryOutside(command: FoundCheck, place: TryPlace, deps: TryDeps): Promise<TriedCheck | null> {
    const timeoutMs = deps.outsideLimitMs ?? TRY_OUTSIDE_LIMIT_SECONDS * 1000;
    const result = await place.outside(command.run, { timeoutMs, startedAt: deps.now(), onStart: (record) => noteTrying(place, record) });
    if (result === null || (result.kind === 'ended' && result.stopped)) return null;
    const ended = result.kind === 'ended' ? result : null;
    if (ended !== null && !ended.groupGone) deps.log(`trying checks: could not stop a process that ${command.name} left running`);
    const tests = ended === null ? null : testsSeen(ended.outputTail);
    const well = ended !== null && ended.exitCode === 0 && !ended.timedOut;
    const failed = well
      ? tests === 0 ? noTests(ended.outputTail) : null
      : whyFailedOutside({ run: command.run, refused: result.kind === 'not_started' ? result.reason : null, exitCode: ended?.exitCode ?? null, timedOut: ended?.timedOut ?? false, output: ended?.outputTail ?? '', limitSeconds: timeoutMs / 1000, stale: place.stale });
    return { ...command, passed: failed === null, writes: false, seconds: Math.round((ended?.durationMs ?? 0) / 100) / 10, tests, failed };
  }

  private async tryOne(command: FoundCheck, place: TryPlace, { machine }: TryAsk, deps: TryDeps): Promise<TriedCheck | null> {
    if (command.outside) return this.tryOutside(command, place, deps);
    const limitMs = deps.limitMs ?? TRY_LIMIT_SECONDS * 1000;
    const isTest = command.kind === 'test' || command.kind === 'e2e';
    for (const writes of command.kind === 'e2e' ? [true] : [false, true]) {
      const start = (ports: boolean): Promise<CommandResult | null> => place.run(command.run, { writes, ports, timeoutMs: limitMs, startedAt: deps.now(), onStart: (record) => noteTrying(place, record) });
      const result = await start(true);
      if (result === null || (result.kind === 'ended' && result.stopped)) return null;
      const ended = result.kind === 'ended' ? result : null;
      if (ended !== null && !ended.groupGone) deps.log(`trying checks: could not stop a process that ${command.name} left running`);
      const seconds = Math.round((ended?.durationMs ?? 0) / 100) / 10;
      const tests = ended === null || !isTest ? null : testsSeen(ended.outputTail);
      if (ended !== null && ended.exitCode === 0 && !ended.timedOut) {
        if (tests !== 0) {
          const tried: TriedCheck = { ...command, passed: true, writes, seconds, tests, failed: null };
          if (deps.portsCost !== true || seconds > SECONDS_TO_REPEAT) return tried;
          const without = await start(false);
          if (without === null || (without.kind === 'ended' && without.stopped)) return null;
          const same = without.kind === 'ended' && without.exitCode === 0 && !without.timedOut && (!isTest || testsSeen(without.outputTail) === tests);
          return same ? { ...tried, ports: false } : tried;
        }
        return { ...command, passed: false, writes: false, seconds, tests, failed: noTests(ended.outputTail) };
      }
      // A copy to write in helps neither one that never began nor one that did not end.
      if (ended !== null && !ended.timedOut && !writes) continue;
      const failed = await whyFailed(
        { run: command.run, refused: result.kind === 'not_started' ? result.reason : null, exitCode: ended?.exitCode ?? null, timedOut: ended?.timedOut ?? false, output: ended?.outputTail ?? '', limitSeconds: limitMs / 1000, stale: place.stale },
        machine,
      );
      return { ...command, passed: false, writes: false, seconds, tests, failed };
    }
    return null;
  }
}

const noTests = (output: string): FailedTry => ({ why: 'no_tests', say: 'It ended without a fault and ran no test, so its passing would show nothing.', tail: lastLines(output) });

// What is kept of a trying outside the wall: it was about the end-to-end tests alone, and what the one before says of the
// other commands still holds.
export function withEarlier(tried: ChecksTried, before: ChecksTried | undefined): ChecksTried {
  if (before === undefined) return tried;
  const again = new Set(tried.results.map((r) => r.name));
  return { ...tried, problem: before.problem, results: [...before.results.filter((r) => !again.has(r.name)), ...tried.results] };
}

// --- What a killed service leaves ---------------------------------------------------

const RECORD = 'trying.json';

// Before the first command there is no process, and the worktree is registered in the owner's repository already.
export function noteTrying({ dir, root }: Pick<TryPlace, 'dir' | 'root'>, process: ProcessRecord | null = null): void {
  writeFileSync(join(dir, RECORD), JSON.stringify({ root, process }), { mode: 0o600 });
}

// The project a leftover place belongs to and the process that was last started in it; null where `dir` is another's.
export function leftTrying(dir: string): { root: string; process: ProcessRecord | null } | null {
  try {
    const { root, process } = JSON.parse(readFileSync(join(dir, RECORD), 'utf8')) as { root: string; process: ProcessRecord | null };
    return { root, process };
  } catch {
    return null;
  }
}
