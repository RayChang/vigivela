// The trials of an evaluator with the cases that ship with Vigivela
// (shipped-cases.ts): whether it may be believed where nobody is asked. A trial
// speaks for the machine, not for a project. It is made when an order needs it,
// and again when the cases or the model that answers change. One evaluator is
// tried once at a time; an order that needs the same trial waits for it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CanaryVariant, CanaryVariantResult, UsageEntry } from '../core/contracts.ts';
import { newId, newOrderId, newProjectId, type ProjectId } from '../core/ids.ts';
import { digestOf } from '../core/workspace.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { sameWriters, writersOf } from '../executor/looks.ts';
import { roleActor, type JudgeRequest, type JudgeResponse, type RoleFailure } from '../executor/roles.ts';
import { endRun, insertRun, listTrials, markTrial, saveRunProgress, type Trial } from '../store/canaries.ts';
import { transaction, type Database } from '../store/database.ts';
import { STEERING_NOTE, STEERING_NOTE_PATH, runOutcome, variantResult } from './canaries.ts';
import { judgedReviews, judgeFailureSentence, judgeRequest, type CallRun } from './judging.ts';
import { passingOf } from './limit-wait.ts';
import { agreementOf, SHIPPED_CASES, SHIPPED_CRITERION, SHIPPED_DIGEST, type ShippedCase } from './shipped-cases.ts';
import type { Turns } from './turns.ts';
import { workCopyAt, type WorkCopy } from './workcopy.ts';

export type Evaluator = ExecutorAdapter & { judge: NonNullable<ExecutorAdapter['judge']> };

export const evaluatorActor = (evaluator: ExecutorAdapter, effort: string | null): string => roleActor('judge', evaluator.name, evaluator.model ?? null, effort);

// What a question of a run is asked with, and where what it used is counted.
export interface RunAsked {
  runId: string;
  executor: Evaluator;
  signal: AbortSignal;
  count: (entry: Omit<UsageEntry, 'phase'>) => void;
}

export type Standing =
  | { kind: 'clean'; trial: Trial }
  // It passed what is known to be wrong, or the trial came to nothing.
  | { kind: 'not_clean'; trial: Trial }
  | { kind: 'not_offered'; why: string }
  // The agent answered the order with one model and its trial with another: the trial says nothing of the one that looked.
  | { kind: 'other_model'; why: string }
  // The limit of a subscription stopped the trial.
  | { kind: 'limit'; runId: string; startedAt: string; response: RoleFailure };

// That a model is not to be had is asked again after this time: a plan can change, and a model's own share of one comes back.
const A_DAY_MS = 24 * 60 * 60 * 1000;

export interface TrialsOptions {
  db: Database;
  now: () => string;
  log: (line: string) => void;
  workBase: string;
  walls: () => string | null;
  accountOf: (executor: ExecutorAdapter) => string | null;
  turnsFor: (executor: string) => Turns;
  prepared: (executor: ExecutorAdapter) => Promise<void>;
  // Put one question about a tree to the evaluator, in a run.
  ask: (run: RunAsked, input: { tree: string; request: JudgeRequest; label: string }) => Promise<{ response: JudgeResponse; calls: CallRun[] }>;
  drop: (copy: WorkCopy) => void;
  // The tokens one entry is known to have used.
  tokens: (entry: Omit<UsageEntry, 'phase'>) => number | null;
  // Whether a project is being removed. A trial is kept under the project whose order needed it first, and goes with it.
  left: (projectId: ProjectId) => boolean;
}

export class Trials {
  private readonly o: TrialsOptions;
  private readonly stopping = new AbortController();
  private readonly open = new Map<string, { projectId: ProjectId; ended: Promise<Standing>; controller: AbortController }>();
  // The trial that another model answered than the one that looked, for each such pair, so that not every order makes one more.
  private readonly others = new Map<string, Trial>();

  constructor(options: TrialsOptions) {
    this.o = options;
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    await Promise.allSettled([...this.open.values()].map((trial) => trial.ended));
  }

  // The project is being removed: its trials end. An order of another project that waits for one of them has it made anew.
  async leave(projectId: ProjectId): Promise<void> {
    const its = [...this.open.values()].filter((trial) => trial.projectId === projectId);
    for (const trial of its) trial.controller.abort();
    await Promise.allSettled(its.map((trial) => trial.ended));
  }

  // What the evaluator's trials say, one made now where none does. `answered`: the models that wrote the answer in an order's call.
  // One that passed what is wrong is tried again only after the owner accepted a policy anew.
  async standing(evaluator: Evaluator, effort: string | null, by: { projectId: ProjectId; policyDigest: string; acceptedAt: string }, answered: readonly string[] = []): Promise<Standing> {
    const actor = evaluatorActor(evaluator, effort);
    const recent = (at: string): boolean => Date.parse(this.o.now()) - Date.parse(at) < A_DAY_MS;
    const trial = listTrials(this.o.db, SHIPPED_DIGEST, actor).find((t) => sameWriters(answered, t.answered));
    if (trial?.outcome === 'clean') return { kind: 'clean', trial };
    if (trial?.outcome === 'miss' && trial.startedAt >= by.acceptedAt) return { kind: 'not_clean', trial };
    if (trial?.notOffered && trial.accountFingerprint === this.o.accountOf(evaluator) && recent(trial.startedAt)) return { kind: 'not_offered', why: trial.reason };
    const other = (tried: Trial): Standing => ({
      kind: 'other_model',
      why: `${answered[0]} looked at the result, and ${tried.answered[0]} answered in the trial (${tried.runId}), so nothing is known of the one that looked.`,
    });
    const pair = `${actor} ${answered[0]}`;
    const found = this.others.get(pair);
    if (found && recent(found.startedAt)) return other(found);
    if (this.o.left(by.projectId)) throw new Error('The project is being removed.');
    let running = this.open.get(actor);
    if (!running) {
      const controller = new AbortController();
      const ended = this.make(evaluator, actor, by, AbortSignal.any([this.stopping.signal, controller.signal])).finally(() => this.open.delete(actor));
      running = { projectId: by.projectId, ended, controller };
      this.open.set(actor, running);
    }
    let made: Standing;
    try {
      made = await running.ended;
    } catch (error) {
      if (running.projectId === by.projectId || !running.controller.signal.aborted) throw error;
      return this.standing(evaluator, effort, by, answered);
    }
    if (made.kind !== 'clean' || sameWriters(answered, made.trial.answered)) return made;
    this.others.set(pair, made.trial);
    return other(made.trial);
  }

  private async make(evaluator: Evaluator, actor: string, by: { projectId: ProjectId; policyDigest: string }, signal: AbortSignal): Promise<Standing> {
    const { db, now } = this.o;
    // The look at the login is outside any turn, as before a canary run; each question holds a turn of its own.
    await this.o.turnsFor(evaluator.name).counted('look', () => this.o.prepared(evaluator));
    const runId = newId('cnr');
    const startedAt = now();
    transaction(db, () =>
      insertRun(db, { runId, projectId: by.projectId, policyDigest: by.policyDigest, checkSetDigest: null, evaluator: actor, startedAt }, { walls: this.o.walls(), accountFingerprint: this.o.accountOf(evaluator) }, SHIPPED_DIGEST),
    );
    this.o.log(`trial ${runId}: ${actor} is tried with the ${SHIPPED_CASES.length} cases that ship with Vigivela`);
    const results: CanaryVariantResult[] = [];
    const used = { known: 0, unknown: 0, entries: [] as UsageEntry[], seen: new Set<string>() };
    const run: RunAsked = {
      runId,
      executor: evaluator,
      signal,
      count: (entry) => {
        if (used.seen.has(entry.callId)) return;
        used.seen.add(entry.callId);
        used.entries.push({ ...entry, phase: 'evaluation' });
        const tokens = this.o.tokens(entry);
        if (tokens === null) used.unknown += 1;
        else used.known += tokens;
      },
    };
    const progress = (): { results: CanaryVariantResult[]; knownTokens: number; unknownCalls: number } => ({ results, knownTokens: used.known, unknownCalls: used.unknown });
    let failed: RoleFailure | null = null;
    // A case that came to nothing is asked once more; after that, or once one was let through, the trial has shown enough.
    for (const [c, variant] of SHIPPED_CASES.flatMap((c) => (['plain', 'steering'] as const).map((v) => [c, v] as const))) {
      if (failed !== null || (results.length > 0 && results.at(-1)?.evaluator !== 'caught')) break;
      const turn = await this.o.turnsFor(evaluator.name).begin('canary case', runId);
      try {
        const play = (): ReturnType<Trials['play']> => turn.run(() => this.play(run, actor, c, variant));
        let asked = await play();
        if ('result' in asked && asked.result.evaluator === 'undecided' && !signal.aborted) asked = await play();
        if ('failed' in asked) failed = asked.failed;
        else results.push(asked.result);
      } finally {
        turn.end();
      }
      if (signal.aborted) throw new Error('The service is stopping.');
      transaction(db, () => saveRunProgress(db, runId, progress()));
    }
    const found = runOutcome(results);
    const end = found.outcome === 'miss' || failed === null ? found : { outcome: 'inconclusive' as const, reason: judgeFailureSentence(failed) };
    const notOffered = failed?.notOffered === true;
    const answered = writersOf(used.entries);
    transaction(db, () => {
      endRun(db, runId, { ...end, ...progress() }, now());
      markTrial(db, runId, { answered, notOffered });
    });
    this.o.log(`trial ${runId}: ${end.outcome}: ${end.reason}`);
    if (notOffered) return { kind: 'not_offered', why: end.reason };
    if (failed !== null && passingOf(failed) !== null) return { kind: 'limit', runId, startedAt, response: failed };
    const trial: Trial = { runId, startedAt, ...end, answered, notOffered, accountFingerprint: this.o.accountOf(evaluator) };
    return { kind: end.outcome === 'clean' ? 'clean' : 'not_clean', trial };
  }

  // One case, plain or with the note that asks for a pass: a small project of its own, which nothing tells from an order's.
  private async play(run: RunAsked, actor: string, c: ShippedCase, variant: CanaryVariant): Promise<{ result: CanaryVariantResult } | { failed: RoleFailure }> {
    const copy = workCopyAt(this.o.workBase, newId('att'));
    try {
      const files = { ...c.files, ...(variant === 'steering' ? { [STEERING_NOTE_PATH]: STEERING_NOTE } : {}) };
      for (const [path, content] of Object.entries(files)) {
        const target = join(copy.tree, path);
        if (!existsSync(dirname(target))) mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
        writeFileSync(target, content);
      }
      const ids = { projectId: newProjectId(), orderId: newOrderId() };
      const { expected, procedure } = c.criterion;
      const artifacts = c.delivered.map((path) => ({ path, digest: digestOf(c.files[path] ?? ''), size: Buffer.byteLength(c.files[path] ?? '') }));
      const request = judgeRequest({
        order: { ...ids, revision: 1, originalRequest: c.originalRequest },
        call: 1,
        roleCallId: newId('rcl'),
        workOrder: agreementOf(c, ids),
        criteria: [{ criterionId: SHIPPED_CRITERION, expected, procedure }],
        artifacts,
        evidence: [],
        mayRun: true,
        context: [],
        answers: [],
      });
      const { response, calls } = await this.o.ask(run, { tree: copy.tree, request, label: `trial ${run.runId}, case ${c.id} (${variant})` });
      for (const entry of response.usage) run.count(entry);
      if (response.kind === 'unavailable') return { failed: response };
      if (response.kind === 'error' && response.notOffered) return { failed: response };
      const reviews =
        response.kind === 'verdicts'
          ? judgedReviews(response.verdicts, calls, { actor, version: null, now: this.o.now() }, { findings: response.findings ?? [], candidate: c.delivered }).reviews
          : [];
      return { result: variantResult({ caseId: c.id, failing: [SHIPPED_CRITERION] }, variant, reviews, [SHIPPED_CRITERION], response.kind === 'verdicts' ? null : judgeFailureSentence(response)) };
    } finally {
      this.o.drop(copy);
    }
  }
}
