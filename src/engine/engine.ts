// The order engine: a LangGraph graph per order revision, checkpointed in the
// service database, driven by a scheduler that runs one order at a time.
//
// The graph only coordinates. Official state lives in the order tables and
// changes only through transition(). Every node reloads that state before it
// acts, because LangGraph may run a node again on resume; the graph pauses with
// interrupt() whenever the order waits for a person or an executor, and a
// decision recorded by a handler resumes it.
import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Annotation, Command, END, interrupt, START, StateGraph } from '@langchain/langgraph';
import type {
  ArtifactRef,
  CommandRun,
  ContextVersion,
  Criterion,
  CriterionReview,
  DecisionCommand,
  LeftOutChange,
  OrderState,
  Review,
  WaitingReason,
  WorkOrder,
  WorkOrderField,
} from '../core/contracts.ts';
import { SCHEMA_VERSION, WORK_ORDER_FIELDS } from '../core/contracts.ts';
import { isRunning, startChild, stopGroup, type StartedChild } from '../executor/process.ts';
import { VigivelaError } from '../core/errors.ts';
import type { ProjectId } from '../core/ids.ts';
import { newId } from '../core/ids.ts';
import { digestOf, landingPath, normalizeRelativePath, reachOf, resolveForRead, resolveForWrite, WorkspacePathError } from '../core/workspace.ts';
import {
  parseExecutorResponse,
  type ContextDocument,
  type ExecutorAdapter,
  type ExecutorChild,
  type ExecutorRequest,
  type ExecutorResponse,
  type ExecutorTools,
  type WorkOrderProposal,
} from '../executor/adapter.ts';
import { inspectFile } from '../project/discovery.ts';
import { transaction, type Database } from '../store/database.ts';
import {
  finishAttempt,
  getAttempt,
  getRevision,
  insertAttempt,
  insertQuestion,
  listAttempts,
  listEvents,
  listOpenProcessAttempts,
  listQuestions,
  markAttemptApplied,
  markAttemptProcessEnded,
  recordAttemptImport,
  recordAttemptProcess,
  recordUsage,
  saveDraft,
  type AttemptRow,
  type ImportRecord,
} from '../store/engine.ts';
import {
  activeAuthorization,
  activeClaim,
  endActiveClaim,
  getClaim,
  getIntent,
  insertArtifact,
  insertReview,
  listArtifacts,
  listIntents,
  listReviews,
  resolveIntent,
  upsertIntent,
  type ClaimRow,
} from '../store/execution.ts';
import { endCheckRun, insertCheckRun, latestCheckSet, listOpenCheckRuns } from '../store/checks.ts';
import { getOrderById, listOpenOrderIds, type OrderRow } from '../store/orders.ts';
import { getProjectById, getSources } from '../store/projects.ts';
import { baselineWarnings, commandVerdict, reviewCriteria, REVIEWER, takeBaseline, versionLabel, versionsOnDisk, type CommandVerdict } from './checks.ts';
import { BunSqliteSaver } from './checkpointer.ts';
import { blockOrder, checkWriteClaim, claimStep, remainingLimits, SERVICE_ACTOR, type ClaimOutcome } from './claims.ts';
import { readChecksFile } from '../project/checks-file.ts';
import { checkEnvironment, runCommand } from './command.ts';
import type { Wall, WallView } from './wall.ts';
import { checkWarnings, resolveCriteria, stillAccepted, withinDeliverables, writeRefusal, type ResolvedCriteria } from './registered.ts';
import { carryExecutable, createWorkCopy, diffWorkCopy, readManifest, removeWorkCopy, workCopyAt, type Manifest, type WorkCopy } from './workcopy.ts';
import { closeOrder } from './report.ts';
import { loadOrder, transition } from './transitions.ts';

export { SERVICE_ACTOR };

export type Logger = (message: string) => void;

// Test-only fault points, honored only with the scripted test executor.
// Test switches, honored only together with the scripted test executor:
// crash_after_publish_write stops the service hard after a write and before it is
// recorded; race_second_worker makes a second worker contend for every execute claim;
// import_error breaks an import off after its first file; crash_after_failed_import
// stops the service hard once such an import is recorded.
export const FAULTS = ['crash_after_publish_write', 'race_second_worker', 'import_error', 'crash_after_failed_import'] as const;
export type Fault = (typeof FAULTS)[number];

const GraphState = Annotation.Root({
  orderId: Annotation<string>(),
  revision: Annotation<number>(),
});
type GraphValues = typeof GraphState.State;

// What a paused graph waits for: the order state version it paused at.
interface PauseMarker {
  orderId: string;
  state: OrderState;
  stateVersion: number;
}

type NodeName = 'intake' | 'execute' | 'review' | 'wait';

export function threadId(orderId: string, revision: number): string {
  return `${orderId}:r${revision}`;
}

function nodeFor(state: OrderState): NodeName | typeof END {
  switch (state) {
    case 'received':
    case 'draft':
      return 'intake';
    case 'queued':
    case 'running':
      return 'execute';
    case 'review':
      return 'review';
    case 'waiting_for_person':
    case 'waiting_for_executor':
    case 'waiting_for_retry':
    case 'blocked':
      return 'wait';
    case 'closed':
      return END;
  }
}

function latestPerPath(refs: readonly ArtifactRef[]): ArtifactRef[] {
  const latest = new Map<string, ArtifactRef>();
  for (const ref of refs) latest.set(ref.path, { path: ref.path, digest: ref.digest, size: ref.size });
  return [...latest.values()];
}

export interface EngineOptions {
  db: Database;
  executor: ExecutorAdapter | null;
  log: Logger;
  now: () => string;
  faults?: ReadonlySet<Fault>;
  // Where the work copies of execution attempts are kept, one directory per
  // attempt: a directory only the service uses.
  workBase: string;
  // What confines the processes the service starts for executors and checks.
  wall: Wall;
  // Directories no executor is given, wherever they lie: the service's state
  // and runtime directories.
  hidden?: readonly string[];
}

export class Engine {
  private readonly db: Database;
  readonly executor: ExecutorAdapter | null;
  private readonly log: Logger;
  private readonly now: () => string;
  private readonly faults: ReadonlySet<Fault>;
  private readonly workBase: string;
  private readonly wall: Wall;
  private readonly hidden: readonly string[];
  private readonly saver: BunSqliteSaver;
  private readonly graph;
  private readonly runners = new Map<string, Promise<void>>();
  private readonly dirty = new Set<string>();
  private readonly calls = new Map<string, AbortController>();
  // Executor processes started by calls in flight, by attempt ID.
  private readonly children = new Map<string, StartedChild>();
  private stopping = false;

  constructor(options: EngineOptions) {
    this.db = options.db;
    this.executor = options.executor;
    this.log = options.log;
    this.now = options.now;
    this.faults = options.faults ?? new Set();
    this.workBase = options.workBase;
    this.wall = options.wall;
    this.hidden = options.hidden ?? [];
    this.saver = new BunSqliteSaver(this.db);
    this.graph = this.build().compile({ checkpointer: this.saver });
  }

  private build() {
    const route = (values: GraphValues): NodeName | typeof END => {
      const row = getOrderById(this.db, values.orderId);
      if (!row || row.revision !== values.revision) return END;
      return nodeFor(row.state);
    };
    const targets: (NodeName | typeof END)[] = ['intake', 'execute', 'review', 'wait', END];
    return new StateGraph(GraphState)
      .addNode('intake', (v: GraphValues) => this.intakeNode(v))
      .addNode('execute', (v: GraphValues) => this.executeNode(v))
      .addNode('review', (v: GraphValues) => this.reviewNode(v))
      .addNode('wait', (v: GraphValues) => this.waitNode(v))
      .addConditionalEdges(START, route, targets)
      .addConditionalEdges('intake', route, targets)
      .addConditionalEdges('execute', route, targets)
      .addConditionalEdges('review', route, targets)
      .addConditionalEdges('wait', route, targets);
  }

  // --- Scheduling -----------------------------------------------------------------

  // Ask the engine to look at an order. Runs for one order never overlap; a kick
  // during a run makes the run go round once more.
  kick(orderId: string): void {
    if (this.stopping || !this.executor) return;
    if (this.runners.has(orderId)) {
      this.dirty.add(orderId);
      return;
    }
    const run = (async () => {
      do {
        this.dirty.delete(orderId);
        try {
          await this.advance(orderId);
        } catch (error) {
          if (!this.stopping) this.log(`order ${orderId}: engine error: ${(error as Error).stack ?? String(error)}`);
        }
      } while (this.dirty.has(orderId) && !this.stopping);
    })().finally(() => this.runners.delete(orderId));
    this.runners.set(orderId, run);
  }

  // After a start or restart: pick up every open order from its checkpoint.
  // The service calls stopLeftoverProcesses() first, before it takes requests.
  recover(): void {
    this.removeStaleWorkCopies();
    for (const orderId of listOpenOrderIds(this.db)) this.kick(orderId);
  }

  // A work copy outlives its call only while its changes wait to be brought
  // in: the attempt of an open order that was not applied yet. Any other is
  // left over (its attempt is unknown, was applied, or its order closed).
  private removeStaleWorkCopies(): void {
    if (!existsSync(this.workBase)) return;
    const open = new Set(listOpenOrderIds(this.db));
    for (const name of readdirSync(this.workBase)) {
      const attempt = getAttempt(this.db, name);
      if (attempt && !attempt.appliedAt && open.has(attempt.orderId)) continue;
      if (this.dropWorkCopy(workCopyAt(this.workBase, name))) this.log(`removed the leftover work copy ${name}`);
    }
  }

  // Call once at start, before the socket accepts requests. No call is in
  // flight then, so every recorded process not seen to end belongs to a
  // service that is gone. Stop it before its step can run again.
  async stopLeftoverProcesses(): Promise<void> {
    await Promise.all(
      listOpenProcessAttempts(this.db).map(async (attempt) => {
        const record = attempt.process;
        if (!record) return;
        const label = `executor process ${record.pid} of attempt ${attempt.number}`;
        if (!isRunning(record)) {
          this.log(`order ${attempt.orderId}: ${label} already ended`);
        } else if (await stopGroup(record)) {
          this.log(`order ${attempt.orderId}: stopped leftover ${label}`);
        } else {
          // Left recorded as open, so the next start tries again.
          this.log(`order ${attempt.orderId}: could not stop leftover ${label}`);
          return;
        }
        const now = this.now();
        transaction(this.db, () => markAttemptProcessEnded(this.db, attempt.attemptId, now));
      }),
    );
    // The same for check commands: a review that was cut short runs again from
    // the start, so its command must not still be running beside the new run.
    await Promise.all(
      listOpenCheckRuns(this.db).map(async (run) => {
        const label = `check process ${run.process.pid} (${run.checkName}, criterion ${run.criterionId})`;
        if (!isRunning(run.process)) {
          this.log(`order ${run.orderId}: ${label} already ended`);
        } else if (await stopGroup(run.process)) {
          this.log(`order ${run.orderId}: stopped leftover ${label}`);
        } else {
          this.log(`order ${run.orderId}: could not stop leftover ${label}`);
          return;
        }
        const now = this.now();
        transaction(this.db, () => endCheckRun(this.db, run.runId, 'interrupted', null, now));
      }),
    );
  }

  // The spawn tool: start the process behind the wall, record it on the
  // attempt before it can matter, and stop its group when the call is stopped.
  // `view` is what the process finds at the project's path: a work copy it may
  // change, or the project itself, read-only.
  private spawnFor(orderId: string, attemptId: string, view: WallView, argv: readonly string[]): ExecutorChild {
    const controller = this.calls.get(orderId);
    if (!controller || controller.signal.aborted) throw new VigivelaError('not_authorized', 'The call was stopped; no process can start.');
    if (getAttempt(this.db, attemptId)?.process) throw new VigivelaError('invalid_request', 'An executor call can start one process.');
    const walled = this.wall.wrap(argv, view, process.env);
    const started = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label }, this.now());
    try {
      transaction(this.db, () => recordAttemptProcess(this.db, attemptId, started.record));
    } catch (error) {
      // An unrecorded process could not be found after a restart: stop it now.
      void stopGroup(started.record, 0);
      throw error;
    }
    this.children.set(attemptId, started);
    this.log(`order ${orderId}: attempt ${attemptId} started executor process ${started.record.pid} (${started.record.executable})`);
    // Stopping the call starts stopping the group at once; the call itself
    // returns only once the group is gone (settleChild).
    controller.signal.addEventListener('abort', () => void stopGroup(started.record), { once: true });
    return { pid: started.record.pid, exited: started.exited };
  }

  // At the end of a call, nothing the call started may keep running: not the
  // process, and not a process it left behind in its group after it exited.
  // Only then does the call return, so no later step of the order can start
  // beside it. A group that cannot be stopped stays recorded as open, and the
  // next start tries again.
  private async settleChild(orderId: string, attemptId: string): Promise<void> {
    const child = this.children.get(attemptId);
    if (!child) return;
    const label = `executor process ${child.record.pid} of attempt ${attemptId}`;
    const outlived = isRunning(child.record);
    if (!(await stopGroup(child.record))) {
      this.log(`order ${orderId}: could not stop ${label} after its call`);
      return;
    }
    this.children.delete(attemptId);
    if (outlived) this.log(`order ${orderId}: stopped ${label}, which outlived its call`);
    transaction(this.db, () => markAttemptProcessEnded(this.db, attemptId, this.now()));
  }

  // Abort executor calls in flight and wait for the runners. An aborted call is
  // not applied; its attempt is recovered after the next start.
  async stop(): Promise<void> {
    this.stopping = true;
    for (const controller of this.calls.values()) controller.abort();
    // Each call returns only once its executor processes are gone (settleChild),
    // so waiting for the runners also means no process outlives a clean stop.
    await Promise.allSettled([...this.runners.values()]);
  }

  // Stop the executor call for one order (cancellation, revocation). Its claim
  // was already ended, so anything it still tries to write is refused.
  abortOrder(orderId: string): void {
    this.calls.get(orderId)?.abort();
  }

  private async advance(orderId: string): Promise<void> {
    const row = getOrderById(this.db, orderId);
    if (!row || row.state === 'closed') return;
    const config = { configurable: { thread_id: threadId(row.orderId, row.revision) }, recursionLimit: 200 };
    const saved = await this.saver.getTuple(config);
    if (!saved) {
      this.log(`order ${orderId}: starting workflow thread ${config.configurable.thread_id}`);
      await this.graph.invoke({ orderId: row.orderId, revision: row.revision }, config);
      return;
    }
    const snapshot = await this.graph.getState(config);
    const pauses = snapshot.tasks.flatMap((task) => task.interrupts ?? []);
    if (pauses.length > 0) {
      const marker = pauses[0]?.value as PauseMarker;
      if (marker.stateVersion === row.stateVersion) return; // still waiting for the same decision
      this.log(
        `order ${orderId}: resuming thread ${config.configurable.thread_id} from checkpoint ${saved.checkpoint.id} (paused at state version ${marker.stateVersion}, now ${row.stateVersion})`,
      );
      await this.graph.invoke(new Command({ resume: { stateVersion: row.stateVersion } }), config);
      return;
    }
    if (snapshot.next.length > 0) {
      this.log(`order ${orderId}: continuing thread ${config.configurable.thread_id} from checkpoint ${saved.checkpoint.id}`);
      await this.graph.invoke(null, config);
    }
  }

  // --- Wait -----------------------------------------------------------------------

  private async waitNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    const marker: PauseMarker = { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion };
    interrupt(marker);
    return {};
  }

  // --- Intake ---------------------------------------------------------------------

  private async intakeNode(values: GraphValues): Promise<Partial<GraphValues>> {
    let row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision || (row.state !== 'received' && row.state !== 'draft')) return {};
    if (row.state === 'received') {
      const seen = row.stateVersion;
      row = transaction(this.db, () =>
        transition(
          this.db,
          { orderId: row.orderId, expectedVersion: seen, from: ['received'], to: 'draft', kind: 'intake_started', actor: SERVICE_ACTOR, step: 'intake' },
          this.now(),
        ),
      );
    }

    // A response that was recorded but not yet acted on (the service stopped in
    // between) is applied as is; the executor is not asked again.
    const last = listAttempts(this.db, row.orderId, row.revision, 'intake').at(-1);
    if (last?.response && !last.appliedAt) {
      this.applyIntake(last);
      return {};
    }
    if (last && !last.endedAt) {
      transaction(this.db, () => finishAttempt(this.db, last.attemptId, 'interrupted', null, this.now()));
    }
    const executor = this.requireExecutor();
    const project = this.requireProject(row.projectId);
    const { documents, versions } = this.contextFor(row.projectId);
    const attemptId = newId('att');
    const number = listAttempts(this.db, row.orderId, row.revision, 'intake').length + 1;
    transaction(this.db, () =>
      insertAttempt(this.db, {
        attemptId,
        orderId: row.orderId,
        revision: row.revision,
        purpose: 'intake',
        number,
        claimId: null,
        executor: executor.name,
        executorVersion: executor.version,
        contextVersions: versions,
        startedAt: this.now(),
      }),
    );
    const request: ExecutorRequest = {
      ...this.baseRequest(row, project.root, documents),
      purpose: 'intake',
      workDir: null,
      attempt: number,
      workOrder: getRevision(this.db, row.orderId, row.revision)?.workOrder ?? null,
      claim: null,
      permittedTools: [],
      remainingLimits: null,
      priorReview: null,
      returnReason: null,
    };
    const tools: ExecutorTools = {
      publish: async () => {
        throw new VigivelaError('not_authorized', 'Intake cannot write files: writing needs a claimed execution step.');
      },
      reportUsage: (entry) => {
        recordUsage(this.db, row.orderId, attemptId, entry, this.now());
      },
      spawn: (argv) => this.spawnFor(row.orderId, attemptId, { root: project.root, source: project.root, writable: false }, argv),
    };
    const attempt = await this.invoke(row.orderId, attemptId, request, tools);
    this.applyIntake(attempt);
    return {};
  }

  // `criteria` are the proposal's criteria as resolveCriteria() returned them:
  // a check that runs a command carries the definition the owner accepted.
  private workOrderFrom(row: OrderRow, proposal: WorkOrderProposal, criteria: Criterion[], contextVersions: ContextVersion[], revision = row.revision): WorkOrder {
    return {
      schemaVersion: SCHEMA_VERSION,
      projectId: row.projectId,
      orderId: row.orderId,
      revision,
      source: { kind: row.sourceKind, interface: row.sourceInterface, requester: row.requester },
      originalRequest: row.originalRequest,
      goal: proposal.goal,
      scope: proposal.scope,
      constraints: proposal.constraints,
      deliverables: proposal.deliverables,
      criteria,
      requiredCapabilities: proposal.requiredCapabilities,
      authorization: null,
      budget: proposal.budget,
      stopConditions: proposal.stopConditions,
      openQuestions: listQuestions(this.db, row.orderId, row.revision),
      impactStudy: proposal.impactStudy,
      contextVersions,
      baseline: null,
    };
  }

  // The draft with its baseline: the tool criteria run on the project as it
  // is now, before any work under this revision.
  private withBaseline(row: OrderRow, workOrder: WorkOrder, now: string): WorkOrder {
    return { ...workOrder, baseline: takeBaseline(this.requireProject(row.projectId).root, workOrder, now) };
  }

  // Dispatch needs a goal, deliverables, checkable criteria, a budget and
  // capabilities the executor can enforce.
  missingForDispatch(workOrder: WorkOrder): string[] {
    const missing: string[] = [];
    if (!workOrder.goal?.trim()) missing.push('a goal');
    if (workOrder.deliverables.length === 0) missing.push('deliverables');
    if (workOrder.criteria.length === 0) missing.push('acceptance criteria');
    if (!workOrder.budget) missing.push('a budget');
    const available = new Set(this.executor?.capabilities ?? []);
    const unavailable = workOrder.requiredCapabilities.filter((c) => !available.has(c));
    if (unavailable.length > 0) missing.push(`capabilities the executor cannot provide (${unavailable.join(', ')})`);
    return missing;
  }

  private applyIntake(attempt: AttemptRow): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, attempt.orderId);
      const response = attempt.response;
      if (!response || row.state !== 'draft' || row.revision !== attempt.revision) {
        // Overtaken (for example cancelled during the call): nothing to apply.
        markAttemptApplied(this.db, attempt.attemptId, now);
        return;
      }
      const executor = this.executor?.name ?? 'executor';
      switch (response.kind) {
        case 'needsDecision':
          this.askQuestion(row, attempt, response, 'intake', now);
          break;
        case 'result': {
          if (!response.proposal) {
            blockOrder(this.db, row, { kind: 'blocked', reason: 'Intake returned no work order proposal.', step: 'intake', commands: ['retry', 'fail', 'cancel'] }, now);
            break;
          }
          const accepted = latestCheckSet(this.db, row.projectId);
          const resolved = resolveCriteria(response.proposal.criteria, accepted, response.proposal.deliverables, this.reach(row.projectId, response.proposal.deliverables));
          const workOrder = this.withBaseline(row, this.workOrderFrom(row, response.proposal, resolved.criteria, attempt.contextVersions), now);
          saveDraft(this.db, row.orderId, row.revision, workOrder, now);
          const missing = this.missingForDispatch(workOrder);
          if (missing.length > 0 || resolved.problems.length > 0) {
            const reasons = [...(missing.length > 0 ? [`it lacks ${missing.join(', ')}`] : []), ...resolved.problems];
            blockOrder(
              this.db,
              row,
              { kind: 'blocked', reason: `The proposed work order cannot be used: ${reasons.join('; ')}.`, step: 'intake', commands: ['retry', 'fail', 'cancel'] },
              now,
            );
            break;
          }
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: row.stateVersion,
              from: ['draft'],
              to: 'waiting_for_person',
              kind: 'contract_proposed',
              actor: executor,
              pendingDecision: { kind: 'approve_revision', revision: row.revision, commands: ['approve', 'cancel'] },
              waiting: {
                cause: 'approval_pending',
                detail: [
                  `Revision ${row.revision} is complete and needs approval before work starts.`,
                  ...resolved.notes,
                  ...baselineWarnings(workOrder.baseline),
                  ...checkWarnings(workOrder, accepted, readChecksFile(this.requireProject(row.projectId).root)),
                ].join(' '),
              },
              step: 'execute',
            },
            now,
          );
          break;
        }
        case 'unavailable':
          this.waitForExecutor(row, response.reason, response.detail, 'intake', now);
          break;
        case 'error':
          this.failedCall(row, response.message, response.retryable, 'intake', now);
          break;
      }
      markAttemptApplied(this.db, attempt.attemptId, now);
    });
  }

  // --- Execution ------------------------------------------------------------------

  private async executeNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision) return {};
    if (row.state === 'queued') await this.startExecution(row);
    else if (row.state === 'running') this.recoverExecution(row);
    return {};
  }

  private async startExecution(queued: OrderRow): Promise<void> {
    if (this.reconcileIntents(queued)) return;
    const row = loadOrder(this.db, queued.orderId);
    if (row.state !== 'queued') return;
    const executor = this.requireExecutor();
    const project = this.requireProject(row.projectId);
    const { documents, versions } = this.contextFor(row.projectId);
    const workers = [`${executor.name}@${process.pid}`];
    if (this.faults.has('race_second_worker')) workers.push(`${executor.name}@${process.pid}/second`);
    await Promise.all(
      workers.map(async (worker) => {
        // Let every contender see the same queued state before any of them claims.
        if (workers.length > 1) await new Promise((resolve) => setImmediate(resolve));
        let outcome: ClaimOutcome;
        try {
          outcome = transaction(this.db, () =>
            claimStep(this.db, { orderId: row.orderId, expectedVersion: row.stateVersion, worker, executor, contextVersions: versions }, this.now()),
          );
        } catch (error) {
          // Another worker claimed the step first: this one runs nothing.
          if (error instanceof VigivelaError && (error.code === 'stale_state' || error.code === 'claim_conflict')) {
            this.log(`order ${row.orderId}: worker ${worker} lost the claim (${error.code})`);
            return;
          }
          throw error;
        }
        if (outcome.kind === 'blocked') {
          this.log(`order ${row.orderId}: not started: ${outcome.row.waiting?.detail ?? 'blocked'}`);
          return;
        }
        this.finishExecute(await this.runExecute(outcome, project.root, documents));
      }),
    );
  }

  private async runExecute(claimed: Extract<ClaimOutcome, { kind: 'claimed' }>, root: string, documents: ContextDocument[]): Promise<AttemptRow> {
    const { row, claim, attempt, grant, limits } = claimed;
    const revision = getRevision(this.db, row.orderId, row.revision);
    const priorReview: Review | null = listReviews(this.db, row.orderId, row.revision).at(-1) ?? null;
    // Why the person sent the work back: a returned candidate or a returned change proposal.
    const returned = listEvents(this.db, row.orderId)
      .filter((e) => e.revision === row.revision && (e.kind === 'correction' || e.kind === 'change_rejected'))
      .at(-1);
    this.log(`order ${row.orderId}: claim ${claim.claimId} (fence ${claim.fence}) starts execute attempt ${attempt.number}`);
    // An executor that edits files itself works in a copy of the project made
    // for this claim. It never writes into the project: after the call the
    // service brings in what the agreement allows (importCandidate).
    let workDir: string | null = null;
    if (this.executor?.writes === 'work_copy') {
      const copy = workCopyAt(this.workBase, attempt.attemptId);
      try {
        createWorkCopy(root, copy, this.hidden);
      } catch (error) {
        // Without its work copy the executor is not called: it would have nowhere to write.
        this.dropWorkCopy(copy);
        return this.finishUncalled(row.orderId, attempt.attemptId, `The work copy of the project could not be made: ${(error as Error).message}`);
      }
      workDir = copy.tree;
      this.log(`order ${row.orderId}: attempt ${attempt.number} works in a copy of the project`);
    }
    const directory = workDir ?? root;
    const request: ExecutorRequest = {
      ...this.baseRequest(row, root, documents),
      workDir,
      purpose: 'execute',
      attempt: attempt.number,
      workOrder: revision ? { ...revision.workOrder, authorization: grant } : null,
      claim: { claimId: claim.claimId, fence: claim.fence, step: claim.step },
      permittedTools: workDir === null ? ['publish'] : [],
      remainingLimits: { tokens: limits.tokensLeft, attempts: limits.attemptsLeft },
      priorReview,
      returnReason: returned?.reason ?? null,
    };
    const tools: ExecutorTools = {
      publish: async (path, content) => {
        if (workDir !== null) {
          throw new VigivelaError('not_authorized', 'This executor works in a copy of the project: it edits files there, and the service brings its changes in after the call.');
        }
        return this.publish(row, claim, attempt, path, content);
      },
      reportUsage: (entry) => {
        recordUsage(this.db, row.orderId, attempt.attemptId, entry, this.now());
      },
      spawn: (argv) => this.spawnFor(row.orderId, attempt.attemptId, { root, source: directory, writable: workDir !== null }, argv),
    };
    return this.invoke(row.orderId, attempt.attemptId, request, tools);
  }

  // A running order without a call in flight: the service stopped during the
  // call. Apply a recorded response, reuse verified artifacts, or run again.
  private recoverExecution(row: OrderRow): void {
    const attempt = listAttempts(this.db, row.orderId, row.revision, 'execute').at(-1);
    const claim = activeClaim(this.db, row.orderId);
    if (!attempt || !claim || attempt.claimId !== claim.claimId || attempt.appliedAt) {
      this.requeue(row, 'The running step had no matching active claim.');
      return;
    }
    if (attempt.response) {
      this.finishExecute(attempt);
      return;
    }
    // A call cut short leaves its work copy in an unknown state: it is not a candidate.
    this.dropWorkCopy(workCopyAt(this.workBase, attempt.attemptId));
    if (this.reconcileIntents(row)) return;
    const artifacts = listArtifacts(this.db, row.orderId, attempt.attemptId);
    const now = this.now();
    if (artifacts.length > 0) {
      const response: ExecutorResponse = {
        kind: 'result',
        proposal: null,
        artifacts: latestPerPath(artifacts).map((a) => a.path),
        summary: 'Recovered after a restart: the attempt was cut short after publishing; its artifacts were verified on disk.',
        usage: [],
      };
      transaction(this.db, () => finishAttempt(this.db, attempt.attemptId, 'recovered', response, now));
      this.log(`order ${row.orderId}: attempt ${attempt.number} was cut short; reusing ${artifacts.length} verified artifact(s)`);
      const recovered = getAttempt(this.db, attempt.attemptId);
      if (recovered) this.applyExecute(recovered);
      return;
    }
    transaction(this.db, () => finishAttempt(this.db, attempt.attemptId, 'interrupted', null, now));
    this.requeue(loadOrder(this.db, row.orderId), `Attempt ${attempt.number} was cut short before it published anything.`);
  }

  private requeue(row: OrderRow, reason: string): void {
    const now = this.now();
    transaction(this.db, () => {
      endActiveClaim(this.db, row.orderId, 'released', now);
      transition(
        this.db,
        { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'], to: 'queued', kind: 'requeued', actor: SERVICE_ACTOR, reason, step: 'execute' },
        now,
      );
    });
    this.log(`order ${row.orderId}: requeued: ${reason}`);
  }

  // Settle writes whose outcome was not recorded. Returns true when the order
  // was blocked because an outcome cannot be established.
  private reconcileIntents(row: OrderRow): boolean {
    const open = listIntents(this.db, row.orderId, ['intended', 'ambiguous']).filter((i) => i.revision === row.revision);
    if (open.length === 0) return false;
    const root = this.requireProject(row.projectId).root;
    const now = this.now();
    const conflicts: string[] = [];
    transaction(this.db, () => {
      const artifacts = listArtifacts(this.db, row.orderId);
      for (const intent of open) {
        let found: string | null = null;
        try {
          const file = resolveForRead(root, intent.path);
          if (existsSync(file)) found = digestOf(readFileSync(file));
        } catch (error) {
          if (!(error instanceof WorkspacePathError)) throw error;
          found = 'outside the project';
        }
        const previous = artifacts.filter((a) => a.path === intent.path && a.operationKey !== intent.operationKey).at(-1);
        if (found === intent.expectedDigest) {
          resolveIntent(this.db, intent.operationKey, 'completed', 'Verified on disk after a restart: the file has the intended digest.', now);
          if (!artifacts.some((a) => a.operationKey === intent.operationKey)) {
            insertArtifact(this.db, {
              artifactId: newId('art'),
              orderId: intent.orderId,
              revision: intent.revision,
              attemptId: intent.attemptId,
              operationKey: intent.operationKey,
              path: intent.path,
              digest: intent.expectedDigest,
              size: intent.size,
              createdAt: now,
            });
          }
        } else if (found === null) {
          resolveIntent(this.db, intent.operationKey, 'absent', 'The file does not exist: the write did not happen.', now);
        } else if (previous && found === previous.digest) {
          resolveIntent(this.db, intent.operationKey, 'absent', 'The file still has the previously published version: the write did not happen.', now);
        } else {
          const detail = `${intent.path}: expected ${intent.expectedDigest}, found ${found}`;
          resolveIntent(this.db, intent.operationKey, 'ambiguous', detail, now);
          conflicts.push(detail);
        }
      }
      if (conflicts.length > 0) {
        blockOrder(
          this.db,
          loadOrder(this.db, row.orderId),
          {
            kind: 'ambiguous_effect',
            reason: `The outcome of an interrupted write cannot be established (${conflicts.join('; ')}). Inspect the file, then retry, fail or cancel.`,
            step: 'execute',
            commands: ['retry', 'fail', 'cancel'],
            payload: { conflicts },
          },
          now,
        );
      }
    });
    for (const intent of open) this.log(`order ${row.orderId}: reconciled write of ${intent.path} (${intent.operationKey})`);
    return conflicts.length > 0;
  }

  // The mediated write. Record the intent, write the file atomically, then
  // record the artifact. The claim check and the write run without yielding,
  // so a cancellation or revocation either precedes the check or follows the write.
  //
  // `executable` is given for a file brought in from a work copy: the file
  // keeps the mode of the one it replaces (a new file is created readable by
  // all), and of the work copy's mode only the executable bit is carried over.
  private publish(order: OrderRow, claim: ClaimRow, attempt: AttemptRow, path: string, content: string | Uint8Array, executable?: boolean): ArtifactRef {
    const rel = normalizeRelativePath(path);
    if (rel === null) throw new VigivelaError('not_authorized', `"${path}" is not a path inside the workspace.`);
    const root = this.requireProject(order.projectId).root;
    const decision = this.writeDecision(order, rel);
    if (!decision.ok) {
      this.log(`order ${order.orderId}: refused a write of ${rel} by attempt ${attempt.number}: ${decision.detail}`);
      throw new VigivelaError('not_authorized', decision.detail);
    }
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const digest = digestOf(bytes);
    const ref: ArtifactRef = { path: rel, digest, size: bytes.length };
    const operationKey = `publish:${attempt.attemptId}:${rel}:${digest}`;
    if (getIntent(this.db, operationKey)?.status === 'completed') return ref; // a retry of a write that already happened
    try {
      transaction(this.db, () => {
        checkWriteClaim(this.db, claim.claimId);
        upsertIntent(this.db, {
          operationKey,
          orderId: order.orderId,
          revision: order.revision,
          attemptId: attempt.attemptId,
          claimId: claim.claimId,
          path: rel,
          expectedDigest: digest,
          size: bytes.length,
          createdAt: this.now(),
        });
      });
    } catch (error) {
      this.log(`order ${order.orderId}: refused a write of ${rel} by claim ${claim.claimId} (fence ${claim.fence}): ${(error as Error).message}`);
      throw error;
    }
    try {
      const target = resolveForWrite(root, rel);
      const temp = join(dirname(target), `.${basename(target)}.${newId('tmp')}`);
      writeFileSync(temp, bytes);
      try {
        if (executable !== undefined) {
          const replaced = existsSync(target) ? lstatSync(target) : null;
          chmodSync(temp, replaced?.isFile() ? replaced.mode & 0o777 : 0o644);
          carryExecutable(temp, executable);
        }
        renameSync(temp, target);
      } catch (error) {
        try {
          unlinkSync(temp);
        } catch {
          // Nothing to clean up.
        }
        throw error;
      }
    } catch (error) {
      // The file system refused the write: the file is as it was, and the
      // intent says so, so that no later start takes it for an open question.
      transaction(this.db, () => resolveIntent(this.db, operationKey, 'absent', `The write failed: ${(error as Error).message}`, this.now()));
      throw error;
    }
    if (this.faults.has('crash_after_publish_write')) {
      this.log(`test fault: stopping hard after writing ${rel}, before recording it`);
      process.kill(process.pid, 'SIGKILL');
    }
    const now = this.now();
    transaction(this.db, () => {
      resolveIntent(this.db, operationKey, 'completed', 'Written by the service.', now);
      insertArtifact(this.db, {
        artifactId: newId('art'),
        orderId: order.orderId,
        revision: order.revision,
        attemptId: attempt.attemptId,
        operationKey,
        path: rel,
        digest,
        size: bytes.length,
        createdAt: now,
      });
    });
    return ref;
  }

  // Whether an executor's write to `rel` is allowed under the approved
  // revision, and why not. The rules are the same for a mediated write and for
  // a change brought in from a work copy: the path stays inside the project; a
  // file a check rests on is written only when the work order lists it, and a
  // path under a standing check only when the revision carries that check; and
  // the write lands inside what the work order delivers.
  private writeDecision(order: OrderRow, rel: string): { ok: true } | { ok: false; reason: 'out_of_scope' | 'protected'; detail: string } {
    const root = this.requireProject(order.projectId).root;
    let landing: string;
    try {
      landing = landingPath(root, rel);
    } catch (error) {
      if (error instanceof WorkspacePathError) return { ok: false, reason: 'out_of_scope', detail: error.message };
      throw error;
    }
    const agreement = getRevision(this.db, order.orderId, order.revision)?.workOrder;
    const deliverables = agreement?.deliverables ?? [];
    const refusal = writeRefusal([rel, landing], latestCheckSet(this.db, order.projectId), { criteria: agreement?.criteria ?? [], deliverables });
    if (refusal) return { ok: false, reason: 'protected', detail: refusal };
    if (!withinDeliverables(landing, this.reach(order.projectId, deliverables))) {
      const list = deliverables.map((d) => d.path).join(', ') || 'none';
      return {
        ok: false,
        reason: 'out_of_scope',
        detail: `${rel} is not among the deliverables of the approved work order (${list}). An executor writes only what the work order lists: propose a change that lists this path.`,
      };
    }
    return { ok: true };
  }

  // What the project holds at a path: null (nothing), the digest of a plain
  // file, "link:<target>" for a link, or "other".
  private onDisk(root: string, rel: string): string | null {
    let file: string;
    try {
      file = resolveForRead(root, rel);
    } catch (error) {
      if (error instanceof WorkspacePathError) return 'other';
      throw error;
    }
    try {
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) return `link:${readlinkSync(file)}`;
      return stat.isFile() ? digestOf(readFileSync(file)) : 'other';
    } catch (error) {
      // Nothing there, or something the service cannot read: that is not a version it knows.
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'other';
    }
  }

  // Remove a work copy, and say so in the log when it cannot be removed.
  private dropWorkCopy(copy: WorkCopy): boolean {
    const gone = removeWorkCopy(copy);
    if (!gone) this.log(`the work copy at ${copy.dir} could not be removed`);
    return gone;
  }

  // A finished execution call: bring in its candidate, then apply its result.
  private finishExecute(attempt: AttemptRow): void {
    if (this.importCandidate(attempt)) this.applyExecute(attempt);
  }

  // The import broke off on something the service did not foresee. What it
  // brought in is on record, the rest is not in the project, and whether that
  // is a usable candidate is not the service's to guess: a person decides.
  // Call inside the transaction that records the import, so that a service
  // stopped right after it cannot take the partial candidate for a whole one.
  private blockAfterFailedImport(attempt: AttemptRow, failure: string, now: string): void {
    const row = loadOrder(this.db, attempt.orderId);
    const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
    if (row.state === 'running' && row.revision === attempt.revision && claim?.status === 'active') {
      blockOrder(
        this.db,
        row,
        {
          kind: 'ambiguous_effect',
          reason: `The changes of attempt ${attempt.number} could not all be brought into the project (${failure}). Inspect the project, then retry, fail or cancel.`,
          step: 'execute',
          commands: ['retry', 'fail', 'cancel'],
          payload: { attemptId: attempt.attemptId },
        },
        now,
      );
    }
    markAttemptApplied(this.db, attempt.attemptId, now);
  }

  // After the execution call of an executor that works in a copy: bring its
  // changes into the project as far as the agreement allows, and record what
  // was brought in and what was left out. It runs before the result is
  // applied, so the review reads the project as the import left it. Running
  // it again after a restart repeats nothing: a change that is already in
  // place is found in place. Returns whether the result may now be applied:
  // false when the import broke off part of the way, and the order was
  // stopped for a person in the same write that recorded what was brought in.
  // It does not throw for anything a work copy can hold.
  private importCandidate(attempt: AttemptRow): boolean {
    const copy = workCopyAt(this.workBase, attempt.attemptId);
    if (!existsSync(copy.dir)) return true;
    const row = loadOrder(this.db, attempt.orderId);
    const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
    const response = attempt.response;
    const manifest = readManifest(copy);
    const inForce = row.state === 'running' && row.revision === attempt.revision && claim?.status === 'active';
    // Nothing is brought in from a call that returned no candidate, whose claim
    // ended, or that proposes another agreement: such a candidate is not reviewed.
    if (!response || response.kind !== 'result' || !claim || !inForce || !manifest || (response.proposal && this.readProposal(row, attempt, response.proposal).changed.length > 0)) {
      this.dropWorkCopy(copy);
      return true;
    }
    const record: ImportRecord = { imported: [], removed: [], leftOut: [], at: this.now() };
    let failure: string | null = null;
    try {
      this.importWorkCopy(row, claim, attempt, copy, manifest, record);
    } catch (error) {
      if (error instanceof VigivelaError) {
        // The claim ended while files were brought in (a cancellation, a revoked
        // grant). Each file already written has its own record; the rest is dropped.
        this.dropWorkCopy(copy);
        this.log(`order ${row.orderId}: stopped bringing in the changes of attempt ${attempt.number}: ${error.message}`);
        return true;
      }
      failure = (error as Error).message;
    }
    const broke = failure;
    transaction(this.db, () => {
      recordAttemptImport(this.db, attempt.attemptId, record);
      if (broke !== null) this.blockAfterFailedImport(attempt, broke, this.now());
    });
    if (broke !== null && this.faults.has('crash_after_failed_import')) {
      this.log('test fault: stopping hard after an import broke off');
      process.kill(process.pid, 'SIGKILL');
    }
    this.dropWorkCopy(copy);
    this.log(`order ${row.orderId}: attempt ${attempt.number}: brought in ${record.imported.length} file(s), removed ${record.removed.length}, left out ${record.leftOut.length}`);
    for (const change of record.leftOut) this.log(`order ${row.orderId}: attempt ${attempt.number}: left out ${change.path} (${change.reason}): ${change.detail}`);
    if (broke !== null) this.log(`order ${row.orderId}: attempt ${attempt.number}: the import broke off: ${broke}`);
    return broke === null;
  }

  // Fills `record` as it goes, so that what was done is known even when it breaks off.
  private importWorkCopy(row: OrderRow, claim: ClaimRow, attempt: AttemptRow, copy: WorkCopy, manifest: Manifest, record: ImportRecord): void {
    const root = this.requireProject(row.projectId).root;
    const diff = diffWorkCopy(copy, manifest);
    const { imported, removed, leftOut } = record;
    for (const entry of diff.irregular) {
      leftOut.push({ path: entry.path, change: 'write', reason: 'not_regular', detail: `${entry.path} was not read: ${entry.detail}.`, digest: null, size: entry.size });
    }
    for (const entry of diff.oversized) {
      leftOut.push({ path: entry.path, change: 'write', reason: 'too_large', detail: `${entry.path} was not read: ${entry.detail}.`, digest: null, size: entry.size });
    }
    const was = (path: string): string | null => {
      const before = manifest[path];
      return before === undefined ? null : before.kind === 'file' ? before.digest : `link:${before.target}`;
    };
    // Removals first: a file may have made way for a directory of its name.
    for (const path of diff.deleted) {
      const base = { path, change: 'delete' as const, digest: null, size: null };
      const decision = this.writeDecision(row, path);
      if (!decision.ok) {
        leftOut.push({ ...base, reason: decision.reason, detail: decision.detail });
        continue;
      }
      const found = this.onDisk(root, path);
      if (found === null) {
        removed.push(path); // already gone: an earlier run of this import removed it
        continue;
      }
      if (found !== was(path)) {
        leftOut.push({ ...base, reason: 'conflict', detail: `The project holds another version of ${path} than the work copy was made from; it was not removed.` });
        continue;
      }
      transaction(this.db, () => checkWriteClaim(this.db, claim.claimId));
      try {
        unlinkSync(resolveForRead(root, path));
      } catch (error) {
        leftOut.push({ ...base, reason: 'conflict', detail: `${path} could not be removed from the project: ${(error as Error).message}` });
        continue;
      }
      removed.push(path);
    }
    for (const file of diff.changed) {
      const base = { path: file.path, change: 'write' as const, digest: file.digest, size: file.bytes.length };
      const decision = this.writeDecision(row, file.path);
      if (!decision.ok) {
        leftOut.push({ ...base, reason: decision.reason, detail: decision.detail });
        continue;
      }
      // The change was made against the version the copy was taken from.
      const found = this.onDisk(root, file.path);
      if (found !== file.digest && found !== was(file.path)) {
        leftOut.push({ ...base, reason: 'conflict', detail: `The project holds another version of ${file.path} than the work copy was made from; the executor's version was not written over it.` });
        continue;
      }
      try {
        imported.push(this.publish(row, claim, attempt, file.path, file.bytes, file.executable));
      } catch (error) {
        if (error instanceof VigivelaError) throw error;
        leftOut.push({ ...base, reason: 'conflict', detail: `${file.path} could not be written into the project: ${(error as Error).message}` });
      }
      if (this.faults.has('import_error') && imported.length === 1) throw new Error(`test fault: the import failed after ${file.path}`);
    }
  }

  private applyExecute(attempt: AttemptRow): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, attempt.orderId);
      const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
      const response = attempt.response;
      if (!response || row.state !== 'running' || row.revision !== attempt.revision || claim?.status !== 'active') {
        // The claim was ended (cancelled, revoked or replaced): the result of an
        // obsolete worker never advances the order.
        markAttemptApplied(this.db, attempt.attemptId, now);
        if (response) this.log(`order ${row.orderId}: ignored the result of obsolete attempt ${attempt.number} (order is ${row.state})`);
        return;
      }
      const executor = this.executor?.name ?? 'executor';
      switch (response.kind) {
        case 'result': {
          // A proposal during execution that alters the agreement pauses for a
          // new decision; the candidate, if any, is not reviewed under the old terms.
          if (response.proposal) {
            const { proposed, changed, resolved } = this.readProposal(row, attempt, response.proposal);
            if (changed.length > 0) {
              endActiveClaim(this.db, row.orderId, 'released', now);
              this.proposeChange(row, attempt, proposed, changed, response.summary, now, resolved.problems, resolved.notes);
              break;
            }
            this.log(`order ${row.orderId}: attempt ${attempt.number} proposed the agreement unchanged; reviewing its candidate`);
            for (const note of resolved.notes) this.log(`order ${row.orderId}: attempt ${attempt.number}: ${note}`);
          }
          endActiveClaim(this.db, row.orderId, 'completed', now);
          const artifacts = latestPerPath(listArtifacts(this.db, row.orderId, attempt.attemptId));
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: row.stateVersion,
              from: ['running'],
              to: 'review',
              kind: 'submitted',
              actor: executor,
              payload: { attemptId: attempt.attemptId, attempt: attempt.number, artifacts, summary: response.summary },
              step: 'review',
            },
            now,
          );
          break;
        }
        case 'needsDecision':
          endActiveClaim(this.db, row.orderId, 'released', now);
          this.askQuestion(row, attempt, response, 'execute', now);
          break;
        case 'unavailable':
          endActiveClaim(this.db, row.orderId, 'released', now);
          this.waitForExecutor(row, response.reason, response.detail, 'execute', now);
          break;
        case 'error':
          endActiveClaim(this.db, row.orderId, 'released', now);
          this.failedCall(row, response.message, response.retryable, 'execute', now);
          break;
      }
      markAttemptApplied(this.db, attempt.attemptId, now);
    });
  }

  // The agreement an execution result proposes, and the fields in which it
  // differs from the one in force (none: the proposal restates the agreement).
  private readProposal(row: OrderRow, attempt: AttemptRow, proposal: WorkOrderProposal): { proposed: WorkOrder; changed: WorkOrderField[]; resolved: ResolvedCriteria } {
    const current = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const resolved = resolveCriteria(proposal.criteria, latestCheckSet(this.db, row.projectId), proposal.deliverables, this.reach(row.projectId, proposal.deliverables));
    const proposed = this.workOrderFrom(row, proposal, resolved.criteria, attempt.contextVersions, row.revision + 1);
    const changed = current ? changedFields(current, proposed) : [...WORK_ORDER_FIELDS];
    // A criterion that could not be resolved was left out of `proposed`,
    // so the criteria may look unchanged: it is a change all the same.
    if (resolved.problems.length > 0 && !changed.includes('criteria')) changed.push('criteria');
    return { proposed, changed, resolved };
  }

  // Save the proposed change as the next revision's draft and pause. The
  // revision in force stays until a person approves, returns or cancels.
  private proposeChange(
    row: OrderRow,
    attempt: AttemptRow,
    proposed: WorkOrder,
    changed: WorkOrderField[],
    summary: string | null,
    now: string,
    problems: readonly string[] = [],
    notes: readonly string[] = [],
  ): void {
    const next = row.revision + 1;
    const draft = this.withBaseline(row, proposed, now);
    saveDraft(this.db, row.orderId, next, draft, now);
    const reason = summary?.trim() || 'The executor proposed a change to the agreement.';
    const missing = this.missingForDispatch(proposed);
    const obstacles = [...(missing.length > 0 ? [`it lacks ${missing.join(', ')}`] : []), ...problems];
    const commands: DecisionCommand[] = obstacles.length > 0 ? ['return', 'cancel'] : ['approve', 'return', 'cancel'];
    const unapprovable = obstacles.length > 0 ? ` It cannot be approved as proposed: ${obstacles.join('; ')}.` : '';
    transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: ['running'],
        to: 'waiting_for_person',
        kind: 'change_proposed',
        actor: this.executor?.name ?? 'executor',
        reason,
        payload: { attemptId: attempt.attemptId, revision: next, changed },
        pendingDecision: { kind: 'approve_change', revision: next, fromRevision: row.revision, changed, reason, commands },
        waiting: {
          cause: 'change_pending',
          detail: [
            `The executor proposes revision ${next}, changing ${changed.join(', ')}: ${reason}${unapprovable} Revision ${row.revision} stays in force until a decision.`,
            ...notes,
            ...baselineWarnings(draft.baseline),
            ...checkWarnings(draft, latestCheckSet(this.db, row.projectId), readChecksFile(this.requireProject(row.projectId).root)),
          ].join(' '),
        },
        step: 'execute',
      },
      now,
    );
    this.log(`order ${row.orderId}: attempt ${attempt.number} proposes revision ${next} (${changed.join(', ')})`);
  }

  // --- Review ---------------------------------------------------------------------

  private async reviewNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision || row.state !== 'review') return {};
    const attempt = listAttempts(this.db, row.orderId, row.revision, 'execute')
      .filter((a) => a.appliedAt && a.response?.kind === 'result')
      .at(-1);
    const revision = getRevision(this.db, row.orderId, row.revision);
    if (!attempt || !revision) {
      const at = this.now();
      transaction(this.db, () =>
        blockOrder(this.db, row, { kind: 'review_failed', reason: 'There is no submitted candidate to review.', step: 'execute', commands: ['retry', 'fail', 'cancel'] }, at),
      );
      return {};
    }
    const root = this.requireProject(row.projectId).root;
    const submitted = latestPerPath(listArtifacts(this.db, row.orderId, attempt.attemptId));
    // Checks that run a command go first, one at a time. They can take minutes,
    // so the order may be cancelled meanwhile: then nothing is recorded.
    const commandCriteria = revision.workOrder.criteria.filter((c) => c.check.kind === 'command');
    const before = commandCriteria.length > 0 ? versionsOnDisk(root, submitted) : null;
    const verdicts = commandCriteria.length > 0 ? await this.runCommandChecks(row, attempt, root, commandCriteria) : new Map<string, CommandVerdict>();
    if (!verdicts) {
      // Stopped: a review cut short is not recorded. After a restart it runs
      // again from the start; a cancelled or revoked order has moved on.
      if (this.stopping) throw new Error('The service is stopping.');
      if (loadOrder(this.db, row.orderId).stateVersion === row.stateVersion) throw new Error(`The checks of order ${row.orderId} were stopped, but the order still waits for review.`);
      return {};
    }
    const now = this.now();
    // The review lists the versions it tested, read from disk with the checks,
    // which can differ from the publication record if the workspace changed.
    const artifacts = versionsOnDisk(root, submitted);
    // A command verdict is about the submitted versions. If one of them changed
    // while the commands ran, nobody knows which version a command saw.
    const moved = before ? movedBetween(before, artifacts) : [];
    if (moved.length > 0) {
      const reason = `${moved.join(', ')} changed while the checks ran.`;
      for (const criterion of commandCriteria) {
        const runs = verdicts.get(criterion.id)?.evidence.runs ?? [];
        if (criterion.check.kind === 'command') verdicts.set(criterion.id, commandVerdict(criterion.check, runs, reason, now));
      }
    }
    // The checks read the files themselves; nothing the executor said is used.
    const checks = reviewCriteria(root, revision.workOrder.criteria, now, verdicts, versionLabel(artifacts));
    for (const ref of submitted) {
      const tested = artifacts.find((a) => a.path === ref.path);
      if (tested?.digest !== ref.digest) {
        this.log(`order ${row.orderId}: ${ref.path} changed after publication (published ${ref.digest}, on disk ${tested?.digest ?? 'missing'})`);
      }
    }
    transaction(this.db, () => {
      const current = loadOrder(this.db, row.orderId);
      if (current.stateVersion !== row.stateVersion) return; // overtaken by a decision
      const sequence = listReviews(this.db, row.orderId, row.revision).length + 1;
      const passed = checks.criteria.filter((c) => c.result === 'pass').length;
      const review: Review = {
        reviewId: newId('rev'),
        revision: row.revision,
        attempt: sequence,
        candidate: attempt.number,
        artifacts,
        criteria: checks.criteria,
        passed,
        total: checks.criteria.length,
        createdAt: now,
      };
      insertReview(this.db, row.orderId, attempt.attemptId, review);
      this.log(`order ${row.orderId}: review ${sequence}: ${passed}/${review.total} criteria pass`);
      const failed = checks.criteria.filter((c) => c.result === 'fail');
      const pending = checks.criteria.filter((c) => c.result === 'pending');
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      const payload = { reviewId: review.reviewId, passed, total: review.total };
      if (checks.unverifiable.length > 0) {
        blockOrder(
          this.db,
          current,
          {
            kind: 'unverifiable_criteria',
            actor: REVIEWER,
            reason: `Some criteria cannot be checked: ${checks.unverifiable.map((u) => `${u.criterionId} (${u.reason})`).join('; ')}`,
            step: 'review',
            commands: ['retry', 'fail', 'cancel'],
            payload,
          },
          now,
        );
      } else if (!grant) {
        blockOrder(this.db, current, { kind: 'not_authorized', reason: `The grant for revision ${row.revision} was revoked.`, step: 'execute', commands: ['fail', 'cancel'], payload }, now);
      } else if (failed.length > 0) {
        // A change that was left out may be why a criterion fails: the executor is told.
        const leftOut = attempt.import?.leftOut ?? [];
        const reason = `Review ${sequence}: ${passed}/${review.total} criteria pass. Failed: ${failed.map((c) => `${c.criterionId} (${failureDetail(c)})`).join('; ')}${leftOutNote(leftOut)}`;
        const limits = remainingLimits(this.db, row.orderId, grant);
        if (limits.exhausted) {
          blockOrder(
            this.db,
            current,
            { kind: 'limit_reached', actor: REVIEWER, reason: `${reason}. ${limits.exhausted}`, step: 'execute', commands: ['fail', 'cancel'], payload },
            now,
          );
        } else {
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: current.stateVersion,
              from: ['review'],
              to: 'queued',
              kind: 'correction',
              actor: REVIEWER,
              reason,
              payload: { ...payload, failed: failed.map((c) => c.criterionId) },
              step: 'execute',
            },
            now,
          );
        }
      } else if (pending.length > 0) {
        const instructions = pending
          .map((p) => {
            const criterion = revision.workOrder.criteria.find((c) => c.id === p.criterionId);
            return `${p.criterionId}: ${criterion?.check.kind === 'human' ? criterion.check.instructions : (criterion?.expected ?? '')}`;
          })
          .join('; ');
        transition(
          this.db,
          {
            orderId: row.orderId,
            expectedVersion: current.stateVersion,
            from: ['review'],
            to: 'waiting_for_person',
            kind: 'judgment_requested',
            actor: REVIEWER,
            payload,
            // retry reviews the files again as they are now: the acceptance applies
            // only to the versions a review read.
            pendingDecision: { kind: 'judge_criteria', criteria: pending.map((p) => p.criterionId), testedVersions: artifacts, commands: ['approve', 'return', 'retry', 'cancel'] },
            waiting: { cause: 'judgment_pending', detail: `Tool checks pass; a person must judge ${instructions}` },
            step: 'review',
          },
          now,
        );
      } else {
        closeOrder(
          this.db,
          {
            orderId: row.orderId,
            expectedVersion: current.stateVersion,
            from: ['review'],
            outcome: 'succeeded',
            kind: 'accepted',
            actor: REVIEWER,
            reason: `All ${review.total} criteria pass on the delivered artifacts.`,
            payload,
          },
          now,
        );
      }
    });
    return {};
  }

  // Run the command criteria of a review. Each check runs once (twice when it
  // is marked unstable), never again until it passes, and once however many
  // criteria name it: they share its verdict. Every run is recorded when it
  // starts and when it ends. Returns null when the run was stopped: the order
  // was cancelled or revoked, or the service is stopping.
  private async runCommandChecks(row: OrderRow, attempt: AttemptRow, root: string, criteria: readonly Criterion[]): Promise<Map<string, CommandVerdict> | null> {
    const verdicts = new Map<string, CommandVerdict>();
    // By check name: within a revision a name stands for one definition.
    const ran = new Map<string, CommandVerdict>();
    const accepted = latestCheckSet(this.db, row.projectId);
    const controller = new AbortController();
    this.calls.set(row.orderId, controller);
    try {
      for (const criterion of criteria) {
        const check = criterion.check;
        if (check.kind !== 'command') continue;
        const shared = ran.get(check.name);
        if (shared) {
          verdicts.set(criterion.id, shared);
          this.log(`order ${row.orderId}: criterion ${criterion.id}: uses the run of ${check.name} made for another criterion`);
          continue;
        }
        // The owner's accepted checks decide what may run today: a command the
        // owner has since changed or removed is not run, whatever the approved
        // revision says.
        if (!stillAccepted(check, accepted)) {
          const reason = `The check ${check.name} is no longer registered with the command this revision was approved with; the accepted checks changed. See "vigivela checks".`;
          verdicts.set(criterion.id, commandVerdict(check, [], reason, this.now()));
          this.log(`order ${row.orderId}: criterion ${criterion.id}: ${check.name} was not run: the accepted checks changed`);
          continue;
        }
        const runs: CommandRun[] = [];
        let problem: string | null = null;
        for (let n = 0; n < (check.unstable ? 2 : 1); n++) {
          if (controller.signal.aborted || this.stopping) return null;
          const runId = newId('run');
          const startedAt = this.now();
          // Behind the wall the project is read-only: a check reads the
          // candidate and writes only to its own scratch space.
          let walled;
          try {
            walled = this.wall.wrap(check.run, { root, source: root, writable: false }, checkEnvironment(process.env));
          } catch (error) {
            problem = `The command of ${check.name} could not be started: ${(error as Error).message}`;
            break;
          }
          const result = await runCommand(walled.argv, {
            cwd: walled.cwd,
            env: walled.env,
            label: walled.label,
            timeoutMs: check.timeoutSeconds * 1000,
            signal: controller.signal,
            startedAt,
            onStart: (record) => {
              transaction(this.db, () =>
                insertCheckRun(this.db, {
                  runId,
                  orderId: row.orderId,
                  revision: row.revision,
                  attemptId: attempt.attemptId,
                  criterionId: criterion.id,
                  checkName: check.name,
                  process: record,
                  startedAt,
                }),
              );
              this.log(`order ${row.orderId}: criterion ${criterion.id}: started ${check.name} as process ${record.pid} (${record.executable})`);
            },
          });
          if (result.kind === 'not_started') {
            problem = `The command of ${check.name} could not be started: ${result.reason}`;
            break;
          }
          const run: CommandRun = {
            runId,
            exitCode: result.exitCode,
            signal: result.signal,
            timedOut: result.timedOut,
            durationMs: result.durationMs,
            outputBytes: result.outputBytes,
            outputDigest: result.outputDigest,
            outputTail: result.outputTail,
          };
          if (!result.groupGone) {
            // Left recorded as open, so the next start tries again.
            this.log(`order ${row.orderId}: criterion ${criterion.id}: could not stop a process ${check.name} left running`);
          } else {
            const ended = this.now();
            transaction(this.db, () => endCheckRun(this.db, runId, result.stopped ? 'stopped' : result.timedOut ? 'timed_out' : 'completed', result.stopped ? null : run, ended));
          }
          if (result.stopped) {
            this.log(`order ${row.orderId}: criterion ${criterion.id}: stopped ${check.name}`);
            return null;
          }
          if (result.outputOpen) {
            this.log(`order ${row.orderId}: criterion ${criterion.id}: ${check.name} left a process outside its group that holds its output; it was not stopped`);
          }
          this.log(`order ${row.orderId}: criterion ${criterion.id}: ${check.name} ${run.timedOut ? 'timed out' : `ended with ${run.exitCode ?? run.signal}`}`);
          runs.push(run);
        }
        const verdict = commandVerdict(check, runs, problem, this.now());
        ran.set(check.name, verdict);
        verdicts.set(criterion.id, verdict);
      }
    } finally {
      this.calls.delete(row.orderId);
    }
    return verdicts;
  }

  // --- Shared ---------------------------------------------------------------------

  private requireExecutor(): ExecutorAdapter {
    if (!this.executor) throw new Error('No executor is configured.');
    return this.executor;
  }

  // Where the deliverables of a proposal deliver to: their paths and the places links lead to.
  private reach(projectId: ProjectId, deliverables: readonly { path: string }[]): string[] {
    return reachOf(
      this.requireProject(projectId).root,
      deliverables.map((d) => d.path),
    );
  }

  private requireProject(projectId: ProjectId): { root: string } {
    const project = getProjectById(this.db, projectId);
    if (!project) throw new Error(`Project ${projectId} does not exist.`);
    return project;
  }

  private contextFor(projectId: ProjectId): { documents: ContextDocument[]; versions: ContextVersion[] } {
    const project = this.requireProject(projectId);
    const sources = getSources(this.db, projectId);
    const documents: ContextDocument[] = [];
    for (const source of [...sources.contextSources, ...sources.skills]) {
      let inspection = inspectFile(project.root, source.path);
      if (inspection.status === 'skipped' && source.kind === 'skill') inspection = inspectFile(project.root, `${source.path}/SKILL.md`);
      if (inspection.status !== 'ok') continue;
      documents.push({ kind: source.kind, path: source.path, digest: inspection.digest, content: inspection.content });
    }
    return { documents, versions: documents.map((d) => ({ path: d.path, digest: d.digest })) };
  }

  private baseRequest(
    row: OrderRow,
    root: string,
    documents: ContextDocument[],
  ): Pick<ExecutorRequest, 'projectId' | 'orderId' | 'revision' | 'projectRoot' | 'workspace' | 'originalRequest' | 'answers' | 'context'> {
    return {
      projectId: row.projectId,
      orderId: row.orderId,
      revision: row.revision,
      projectRoot: root,
      workspace: root,
      originalRequest: row.originalRequest,
      answers: listQuestions(this.db, row.orderId, row.revision)
        .filter((q) => q.answer !== null)
        .map((q) => ({ questionId: q.questionId, question: q.text, answer: q.answer ?? '' })),
      context: documents,
    };
  }

  // Run one executor call and record its validated response and usage. A call
  // cut short by shutdown is not recorded: the attempt stays open and is
  // recovered after the next start.
  // Record an attempt whose executor was never called as a failed call.
  private finishUncalled(orderId: string, attemptId: string, message: string): AttemptRow {
    const response: ExecutorResponse = { kind: 'error', message, retryable: false, usage: [] };
    transaction(this.db, () => finishAttempt(this.db, attemptId, response.kind, response, this.now()));
    this.log(`order ${orderId}: ${message}`);
    const attempt = getAttempt(this.db, attemptId);
    if (!attempt) throw new Error(`Attempt ${attemptId} vanished.`);
    return attempt;
  }

  private async invoke(orderId: string, attemptId: string, request: ExecutorRequest, tools: ExecutorTools): Promise<AttemptRow> {
    const executor = this.requireExecutor();
    const controller = new AbortController();
    this.calls.set(orderId, controller);
    let response: ExecutorResponse;
    try {
      response = parseExecutorResponse(await executor.run(request, tools, controller.signal));
    } catch (error) {
      response = {
        kind: 'error',
        message: error instanceof VigivelaError ? error.message : `The executor failed: ${(error as Error).message}`,
        retryable: false,
        usage: [],
      };
    } finally {
      this.calls.delete(orderId);
      await this.settleChild(orderId, attemptId);
    }
    if (this.stopping) throw new Error('The service is stopping.');
    const now = this.now();
    transaction(this.db, () => {
      finishAttempt(this.db, attemptId, response.kind, response, now);
      for (const entry of response.usage) recordUsage(this.db, orderId, attemptId, entry, now);
    });
    const attempt = getAttempt(this.db, attemptId);
    if (!attempt) throw new Error(`Attempt ${attemptId} vanished.`);
    return attempt;
  }

  private askQuestion(
    row: OrderRow,
    attempt: AttemptRow,
    response: Extract<ExecutorResponse, { kind: 'needsDecision' }>,
    returnStep: 'intake' | 'execute',
    now: string,
  ): void {
    const questionId = newId('qst');
    insertQuestion(this.db, {
      questionId,
      orderId: row.orderId,
      revision: row.revision,
      attemptId: attempt.attemptId,
      text: response.question,
      evidence: response.evidence,
      expectedDecision: response.expectedDecision,
      returnStep,
      askedAt: now,
    });
    transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: [row.state],
        to: 'waiting_for_person',
        kind: 'question_asked',
        actor: this.executor?.name ?? 'executor',
        payload: { questionId },
        pendingDecision: {
          kind: 'answer_question',
          questionId,
          question: response.question,
          expectedDecision: response.expectedDecision,
          commands: ['reply', 'cancel'],
        },
        waiting: { cause: 'question_pending', detail: response.question },
        step: returnStep,
      },
      now,
    );
  }

  private waitForExecutor(row: OrderRow, reason: string, detail: string, step: string, now: string): void {
    const waiting: WaitingReason = { cause: `executor_${reason}`, detail: detail || `The executor is unavailable (${reason}).` };
    transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: [row.state],
        to: 'waiting_for_executor',
        kind: 'executor_unavailable',
        actor: SERVICE_ACTOR,
        reason: waiting.detail,
        pendingDecision: { kind: 'resolve_block', reason: waiting.detail, commands: ['retry', 'fail', 'cancel'] },
        waiting,
        step,
      },
      now,
    );
  }

  private failedCall(row: OrderRow, message: string, retryable: boolean, step: string, now: string): void {
    const reason = `The executor reported an error: ${message}`;
    if (!retryable) {
      blockOrder(this.db, row, { kind: 'executor_error', reason, step, commands: ['retry', 'fail', 'cancel'] }, now);
      return;
    }
    transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: [row.state],
        to: 'waiting_for_retry',
        kind: 'temporary_failure',
        actor: SERVICE_ACTOR,
        reason,
        pendingDecision: { kind: 'resolve_block', reason, commands: ['retry', 'fail', 'cancel'] },
        waiting: { cause: 'temporary_failure', detail: reason },
        step,
      },
      now,
    );
  }
}

const FAILURE_OUTPUT_CHARS = 800;

// What a failed criterion says to the executor that must correct the work. A
// failed command adds the end of its output: the exit status alone does not
// say what to fix.
// What the candidate changed that was not brought into the project, as a
// sentence for the executor; empty when nothing was left out.
function leftOutNote(leftOut: readonly LeftOutChange[]): string {
  if (leftOut.length === 0) return '';
  const shown = leftOut.slice(0, 20).map((c) => `${c.path} (${c.change === 'delete' ? 'its removal: ' : ''}${LEFT_OUT_WORDS[c.reason]})`);
  const more = leftOut.length > shown.length ? ` and ${leftOut.length - shown.length} more` : '';
  return `. Not brought into the project from the work copy: ${shown.join('; ')}${more}`;
}

const LEFT_OUT_WORDS: Record<LeftOutChange['reason'], string> = {
  out_of_scope: 'outside the deliverables',
  protected: 'protected',
  not_regular: 'not a plain file',
  too_large: 'too large',
  conflict: 'the project file changed meanwhile',
};

function failureDetail(c: CriterionReview): string {
  const observed = c.evidence?.observed ?? 'no evidence';
  const output = c.evidence?.runs?.at(-1)?.outputTail.trim() ?? '';
  return output === '' ? observed : `${observed} Its output ends: ${output.slice(-FAILURE_OUTPUT_CHARS)}`;
}

// Paths whose version differs between two readings of the same artifacts.
function movedBetween(before: readonly ArtifactRef[], after: readonly ArtifactRef[]): string[] {
  const paths = new Set([...before, ...after].map((a) => a.path));
  return [...paths].filter((path) => before.find((a) => a.path === path)?.digest !== after.find((a) => a.path === path)?.digest);
}

// A field of the agreement as it is compared. Which accepted checks file a
// command was copied from is where it came from, not what was agreed: the same
// check from a file accepted later is the same criterion.
function agreed(workOrder: WorkOrder, field: WorkOrderField): unknown {
  if (field !== 'criteria') return workOrder[field] ?? null;
  return workOrder.criteria.map((c) => (c.check.kind === 'command' ? { ...c, check: { ...c.check, registration: null } } : c));
}

// Agreement fields where a proposed work order differs from the one in force.
function changedFields(current: WorkOrder, proposed: WorkOrder): WorkOrderField[] {
  return WORK_ORDER_FIELDS.filter((f) => JSON.stringify(agreed(current, f)) !== JSON.stringify(agreed(proposed, f)));
}
