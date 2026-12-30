// RPC handlers. Each one runs synchronously from start to finish, so two
// requests never interleave inside a handler; writes also run in a transaction
// so a crash leaves either the whole change or none of it.
import type { ExecutorChoice } from '../core/contracts.ts';
import type { LoginExchanger, LogoutRunner } from './login.ts';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import {
  SCHEMA_VERSION,
  type Audit,
  type AuditEntry,
  type AuditsView,
  type CanariesView,
  type CanaryRun,
  type ChecksView,
  type ConfigView,
  type DashboardTicket,
  type DashboardView,
  type DeliveryChoice,
  type InitOffer,
  type InitPreview,
  type MachineSettingsView,
  type OrderState,
  type ProjectWithOtherChoice,
  type InitResult,
  type JournalView,
  type NextAction,
  type Observation,
  type ObservationResult,
  type ReportView,
  type OrderCallsView,
  type OrderList,
  type OrderStart,
  type OrderStatus,
  type RejectedAnswerView,
  type OrderView,
  type PendingDecision,
  type PolicySet,
  type PolicyView,
  type ProgramFound,
  type RepositoryMade,
  type ProjectList,
  type ProjectRecord,
  type ProjectRemote,
  type ProjectSummary,
  type SourceSet,
  type SubmissionResult,
  type TriedDefault,
  type WallLookResult,
  type WallStatus,
} from '../core/contracts.ts';
import type { Waits } from '../core/causes.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId, newOrderId, newProjectId, type OrderId, type ProjectId } from '../core/ids.ts';
import { FormError, pathsNotToTouch, relationIn, type Relation } from '../core/order-form.ts';
import type { AuditsDoneParams, CanariesParams, CanariesRemoveParams, ChecksAcceptParams, ConfigExecutorParams, ExecutorChoiceParams, HealthResult, InitParams, InProject, JournalParams, ListParams, MachineChangeParams, MachineKeyParams, ObserveParams, PolicyAcceptParams, StatusParams, SubmitParams } from '../core/protocol.ts';
import { capitalized, executorName, idleWords, notifyProgram, placeWord, startedWords, waitsForOwner } from '../core/words.ts';
import { CHECKS_FILE, readChecksFile } from '../project/checks-file.ts';
import { discoverSources } from '../project/discovery.ts';
import { basicPoliciesFor, POLICY_FILE, readPolicyFile } from '../project/policy-file.ts';
import { prepareKeyFile } from '../project/secrets.ts';
import { canonicalDir } from '../project/resolve.ts';
import { selectSources } from '../project/selection.ts';
import { insertCheckSet, latestCheckSet } from '../store/checks.ts';
import { chosenDelivery, deliveryOf, insertDelivery, insertOrderRequest, insertOrderTree, orderRequestOf, orderTreeOf, type NewOrderTree } from '../store/deliveries.ts';
import { transaction, type Database } from '../store/database.ts';
import { insertPolicySet, latestPolicySet, shadowCounts } from '../store/policy.ts';
import { insertHold, latestRun, listCases, listHolds } from '../store/canaries.ts';
import { getAudit, listOpenAudits, recordLook } from '../store/audits.ts';
import { listSystemDecisions } from '../store/policy.ts';
import { getOrder, getOrderById, insertOrder, listOpenOrderIds, listOrders, type NewOrder, type OrderRow } from '../store/orders.ts';
import {
  findEnclosingProject,
  findProjectByRoot,
  getProjectById,
  getSources,
  insertProject,
  listProjects,
  replaceSources,
  setPageCommand,
  touchProject,
  type ProjectRow,
} from '../store/projects.ts';
import { isBeingRemoved } from '../store/removals.ts';
import { findRequest, recordRequest } from '../store/requests.ts';
import { withSeries } from '../store/series.ts';
import { isWorkLoop } from '../engine/blocks.ts';
import type { Engine } from '../engine/engine.ts';
import { filesOf, placeOf } from '../engine/ordertree.ts';
import { makeRepository, NotMade, repositoryAt } from '../engine/new-repository.ts';
import { lookAtRemote } from '../engine/remote.ts';
import { besideMainLine, branchRef, commitOf, gitOrThrow, lookAtRepository } from '../engine/repository.ts';
import { pageCommandsOf } from '../project/page.ts';
import { lookForProgram, programFacts, programsFor, type OfferedRemote, type ProgramName } from '../engine/programs.ts';
import { inSeriesInstead, requestChoice, requestNext, requestWait } from '../engine/requests.ts';
import { passedWords } from '../engine/earlier.ts';
import { joinedSeries, seriesWait } from '../engine/series.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import type { RolePurpose } from '../executor/roles.ts';
import { resultWords } from '../engine/report.ts';
import { largeWork, withWorkedBy } from '../engine/worked.ts';
import { nameOf } from '../engine/request-text.ts';
import { briefFor } from '../engine/ladder.ts';
import { reachOrdersAgreedBefore } from '../engine/later-checks.ts';
import { blockRecord, listBlocks, listOpenBlocks } from '../store/blocks.ts';
import { getQuestion, getRevision, listOrderAttemptResponses, openAttempt } from '../store/engine.ts';
import { openRoleCall } from '../store/roles.ts';
import { getReport, insertObservation, latestAuthorization, listObservations, listReviews } from '../store/execution.ts';
import { CREDENTIAL_STORES, CredentialError, KEY_FILE_HINT, parseCredentialReference } from '../executor/credentials.ts';
import { CODEX_CLI } from '../executor/codex.ts';
import { CODEX_LOGIN_PENDING } from '../executor/codex-login.ts';
import type { CodexAccount } from './codex-account.ts';
import { MODEL_API, MODEL_API_DEFAULT_MODEL, modelBillingSource, modelEndpoint } from '../executor/model-api.ts';
import { insertExecutorChoice, latestChoicesOfProjects, latestExecutorChoice, type ChoiceSettings } from '../store/executors.ts';
import { insertMachineSettings, lastChangeOf, latestMachineSettings, type MachinePart } from '../store/machine.ts';
import { getTryout } from '../store/tryouts.ts';
import { readOrderCalls } from '../store/calls.ts';
import { listEntries, sameWall, type Act, type ServiceSink } from '../store/journal.ts';
import type { Interface } from '../core/protocol.ts';
import { howFar } from '../engine/steps.ts';
import { idleSwitch } from '../executor/looks.ts';
import { attemptsOf } from '../engine/policy.ts';
import { choiceProblems, choiceView, DEFAULT_CALL_TIMEOUT_SECONDS, DEFAULT_MAX_ATTEMPTS, withoutWallOff, type Connections, type ExecutorRegistry } from './executors.ts';

export interface ServiceContext {
  db: Database;
  health: HealthResult;
  engine: Engine;
  executors: ExecutorRegistry;
  wall: WallKeeper;
  // The adapter that plays an executor with the settings the owner agreed to, for a try-out: the same kinds the
  // registry makes for a project's choice, made for a candidate that is not anyone's choice yet. Null for a
  // name the service has no adapter for.
  adapterFor: (executor: string, settings: ChoiceSettings) => ExecutorAdapter | null;
  notices: NoticeKeeper;
  // The page the service serves on this machine.
  dashboard: DashboardKeeper;
  // The requests at the remotes, looked at before an order is shown.
  watched: { refresh(rows: readonly OrderRow[]): Promise<void> };
  // The exchange of Vigivela's own login of Claude Code (`login.*`).
  login: LoginExchanger;
  // The sign-out of that login (`logout.*`).
  logout: LogoutRunner;
  codex?: { account: CodexAccount; login: LoginExchanger; logout: LogoutRunner };
  now: () => string;
  // Where the service tells its own entries of the journal: a look that found the wall changed.
  journal: ServiceSink;
}

// What the requests need of the page (src/service/dashboard.ts).
export interface DashboardKeeper {
  view(): DashboardView;
  ticket(): DashboardTicket;
  // Whether a port can be had. Throws where it cannot, with the reason.
  tryOut(port: number): void;
  // Open the page at the port it is to have now, or close it.
  settle(): Promise<void>;
}

// What a change of the machine's settings needs of the notices (src/service/notices.ts).
export interface NoticeKeeper {
  // Run a program before it is named. Throws when it does not work, with the reason.
  tryOut(name: string): Promise<void>;
  // Call inside the transaction that names a program where none was: the waits that are there already are not told.
  leaveOut(name: string): void;
}

// The project's choice of executor, with the attempts its accepted rules would give where the owner named no number.
export const projectChoice = (db: Database, projectId: string): ExecutorChoice | null => choiceView(latestExecutorChoice(db, projectId), latestPolicySet(db, projectId)?.rules ?? null);

// What an order's status is read with.
export type StatusContext = Pick<ServiceContext, 'db' | 'engine' | 'now'>;

function projectRecord(db: Database, row: ProjectRow, sources: SourceSet): ProjectRecord {
  const choice = projectChoice(db, row.projectId);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: row.projectId,
    root: row.root,
    contextSources: sources.contextSources,
    skills: sources.skills,
    ...(sources.leftOut ? { leftOut: sources.leftOut } : {}),
    executor: choice?.executor ?? null,
    allowedCapabilities: row.allowedCapabilities,
    budget: choice?.budget ?? null,
    page: row.page,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// The owner's rules: the policy they accepted, the file in the project now,
// and the basic policy of this version. Reading changes nothing.
export function policyView(ctx: ServiceContext, project: ProjectRow): PolicyView {
  const accepted = latestPolicySet(ctx.db, project.projectId) ?? null;
  // A hold the owner has not lifted by accepting a policy again.
  const holds = listHolds(ctx.db, project.projectId, 'accept').filter((h) => accepted !== null && h.heldAt >= accepted.acceptedAt);
  const file = readPolicyFile(project.root);
  const [basic, asking] = basicPoliciesFor(deliveryOf(ctx.db, project.projectId).way);
  let upToDate: boolean;
  if (file.status === 'ok') upToDate = accepted?.source === 'file' && accepted.digest === file.digest;
  else if (file.status === 'missing') upToDate = accepted === null || (accepted.source === 'basic' && (accepted.digest === basic.digest || accepted.digest === asking?.digest));
  else upToDate = false;
  // How far an order gets: by the project's choice of executor, or by what one with no number of attempts would give.
  const chosen = latestExecutorChoice(ctx.db, project.projectId);
  const settings = chosen?.settings ?? { budget: { maxAttempts: DEFAULT_MAX_ATTEMPTS }, attemptsNamed: false as const };
  // A stronger model adds a step only where the switch for it is on and can act.
  const stronger = chosen?.settings?.strongerWork === true && idleSwitch('stronger', chosen.executor, chosen.settings.model, chosen.settings.planningModel ?? null) !== 'none_above';
  const rules = accepted?.rules ?? null;
  return {
    reach: howFar(attemptsOf(settings, rules), rules?.limits.reviewRounds ?? null, rules?.limits.noProgress === 'stop', stronger),
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    path: POLICY_FILE,
    accepted,
    file,
    basic: { path: basic.path, digest: basic.digest, rules: basic.rules },
    ...(asking ? { asking: { path: asking.path, digest: asking.digest, rules: asking.rules } } : {}),
    upToDate,
    wallInForce: ctx.engine.wallInForce(),
    shadow: shadowCounts(ctx.db, project.projectId),
    ...(holds.length > 0 ? { holds } : {}),
  };
}

export function handlePolicyShow(ctx: ServiceContext, params: ListParams): PolicyView {
  return policyView(ctx, requireProject(ctx.db, params));
}

// The project owner accepts a policy by the digest they reviewed: the policy
// file of the project, or, where the project has no policy file, the basic
// policy that ships with Vigivela. From then on the service decides at the
// gates the policy gives it, from its own copy: a later change to the file, or
// a later version of the basic policy, has no effect until it is accepted too.
// Nothing else puts a policy in force: not an init by itself (where the owner says yes to its question, the command line sends this
// request), and not an upgrade.
export function handlePolicyAccept(ctx: ServiceContext, params: PolicyAcceptParams, act: Act | null = null): PolicyView {
  const { db } = ctx;
  const project = requireProject(db, params);
  if (act) act.projectId = project.projectId;
  const file = readPolicyFile(project.root);
  const shipped = basicPoliciesFor(deliveryOf(db, project.projectId).way);
  let set: Omit<PolicySet, 'acceptedBy' | 'acceptedAt'>;
  if (params.basic) {
    // Rules the project has take the place of the basic set.
    if (file.status !== 'missing') {
      throw new VigivelaError('invalid_request', `The project has a policy file (${POLICY_FILE}), so the basic policy does not apply. Accept the file: vigivela policy accept.`, {
        path: POLICY_FILE,
      });
    }
    const basic = shipped.find((p) => p.digest === params.digest);
    if (!basic) {
      throw new VigivelaError(
        'policy_changed',
        `The basic policy of this version is ${shipped[0].digest}, not ${params.digest}: it is not the one you reviewed. Look at it again (vigivela policy) and accept the digest shown.`,
        { path: shipped[0].path, reviewed: params.digest, found: shipped[0].digest },
      );
    }
    set = { source: 'basic', path: basic.path, digest: basic.digest, rules: basic.rules };
  } else {
    if (file.status === 'missing') {
      throw new VigivelaError('path_not_found', `${POLICY_FILE} does not exist in ${project.root}. A project without a policy file can accept the basic policy: vigivela policy accept --basic.`, {
        path: POLICY_FILE,
      });
    }
    if (file.status === 'invalid') throw new VigivelaError('invalid_request', `The policy file cannot be accepted: ${file.reason}.`, { path: POLICY_FILE });
    if (file.digest !== params.digest) {
      throw new VigivelaError(
        'policy_changed',
        `${POLICY_FILE} is ${file.digest}, not ${params.digest}: it is not the file you reviewed. Look at it again (vigivela policy) and accept the digest shown.`,
        { path: POLICY_FILE, reviewed: params.digest, found: file.digest },
      );
    }
    set = { source: 'file', path: POLICY_FILE, digest: file.digest, rules: file.rules };
  }
  transaction(db, () => {
    // Accepting what is already in force adds nothing, unless a gate is held:
    // accepting a policy again, the same file too, lifts the hold.
    const inForce = latestPolicySet(db, project.projectId);
    const held = inForce !== undefined && listHolds(db, project.projectId, 'accept').some((h) => h.heldAt >= inForce.acceptedAt);
    const same = inForce?.source === set.source && inForce.digest === set.digest && !held;
    act?.record(db, { source: set.source, path: set.path, digest: set.digest, replaced: inForce ? { source: inForce.source, digest: inForce.digest } : null, added: !same });
    if (same) return;
    insertPolicySet(db, newId('pol'), project.projectId, { ...set, acceptedBy: `person:${params.requester ?? 'unknown'}`, acceptedAt: ctx.now() });
  });
  // A policy can move a gate: a retry the service had scheduled may now be a
  // person's, which the engine finds out when it looks at the order again.
  ctx.engine.rulesChanged(project.projectId);
  ctx.engine.tryEvaluators(project.projectId);
  return policyView(ctx, project);
}

export function handleInit(ctx: ServiceContext, params: InitParams, act: Act | null = null): InitResult | Promise<InitResult | InitPreview> {
  const { db } = ctx;
  const cwd = canonicalDir(params.cwd);

  // Without an explicit path, init inside a registered project updates that
  // project; with one, it registers exactly that directory.
  let root: string;
  let existing: ProjectRow | undefined;
  if (params.path !== null) {
    root = canonicalDir(resolve(cwd, params.path));
    existing = findProjectByRoot(db, root);
  } else {
    existing = findEnclosingProject(db, cwd);
    root = existing?.root ?? cwd;
  }

  const discovered = discoverSources(root);
  const saved = existing ? getSources(db, existing.projectId) : null;
  const { toSave, skipped } = selectSources({
    root,
    cwd,
    discovered,
    saved,
    add: params.add,
    exclude: params.exclude,
  });

  if (params.mode === 'preview') {
    return offerOf(ctx, root, existing, params.mainLine).then((offer) => ({
      schemaVersion: SCHEMA_VERSION,
      root,
      registered: existing !== undefined,
      projectId: existing?.projectId ?? null,
      discovered: { contextSources: discovered.contextSources, skills: discovered.skills },
      skipped,
      saved,
      toSave,
      offer,
    }));
  }

  const { deliver } = params;
  if (deliver === null) return registerProject(ctx, params, act, root, toSave, null);
  if (deliver === 'directory') return registerProject(ctx, params, act, root, toSave, { way: 'directory' });
  return registerForBranches(ctx, params, act, root, toSave, deliver, existing);
}

// Orders on branches need a repository git can do it in: that is looked at, or made, before anything is saved.
async function registerForBranches(ctx: ServiceContext, params: InitParams, act: Act | null, root: string, toSave: SourceSet, deliver: 'branch' | 'request', existing: ProjectRow | undefined): Promise<InitResult> {
  let made: RepositoryMade | null = null;
  if (params.makeRepository) {
    try {
      made = await makeRepository(root);
    } catch (error) {
      if (!(error instanceof NotMade)) throw error;
      throw new VigivelaError('invalid_request', `Nothing was saved, and no repository was made. ${error.message}`, { reason: error.message });
    }
  }
  // The one chosen before stays until another is named.
  const before = existing ? chosenDelivery(ctx.db, existing.projectId) : null;
  const kept = params.mainLine === null && before && before.way !== 'directory' ? before.mainLine : null;
  const look = await lookAtRepository(root, params.mainLine ?? kept);
  if (!look.ok) {
    const gone = kept !== null && (await commitOf(root, branchRef(kept))) === null;
    throw new VigivelaError('invalid_request', `Nothing was saved: orders of this project cannot have a branch of their own. ${look.reason}${gone ? ' It was the main line; name the one that is it now: --main-line <branch>.' : ''}`, { reason: look.reason });
  }
  const { mainLine } = look;
  const on = params.mainLine === null ? await besideMainLine(root, mainLine) : null;
  const result = deliver === 'request' ? await registerForRequests(ctx, params, act, root, toSave, mainLine, existing) : registerProject(ctx, params, act, root, toSave, { way: 'branch', mainLine }, made);
  return { ...result, ...(made ? { repositoryMade: made } : {}), ...(on ? { otherBranch: on.name } : {}) };
}

// What the project has to choose from: where its results can go, and the command that starts its page.
const MAX_REMOTES_OFFERED = 5;

async function offerOf(ctx: ServiceContext, root: string, existing: ProjectRow | undefined, asked: string | null): Promise<InitOffer> {
  const delivery = existing ? chosenDelivery(ctx.db, existing.projectId) : null;
  const chosen = asked === null && delivery && delivery.way !== 'directory' ? await repositoryAt(root, delivery.mainLine) : null;
  const repository = chosen?.status === 'ok' ? chosen : await repositoryAt(root, asked);
  const remotes: InitOffer['remotes'] = [];
  const reached: OfferedRemote[] = [];
  if (repository.status === 'ok') {
    const first = await lookAtRemote(root, repository.mainLine);
    const names = first.ok ? [first.remote.name, ...(await gitOrThrow(root, ['remote'])).split('\n').filter((name) => name !== '' && name !== first.remote.name)] : first.remotes;
    for (const name of names.slice(0, MAX_REMOTES_OFFERED)) {
      const look = await lookAtRemote(root, repository.mainLine, name);
      if (!look.ok) continue;
      const { host, path, web } = look.remote;
      const service = look.remote.service ?? (host === null ? 'other' : null);
      remotes.push({ name, host, path, web, service });
      const former = delivery?.way === 'request' && delivery.remote.name === name && delivery.remote.host === host ? delivery.remote.service : null;
      reached.push({ name, host, path, web, service: service ?? former });
    }
  }
  const on = repository.status === 'ok' ? await besideMainLine(root, repository.mainLine) : null;
  const pages = pageCommandsOf(root);
  return { repository, remotes, delivery, ...(on ? { otherBranch: on } : {}), page: existing?.page ?? null, pageFound: pages.proposed, pagesFound: pages.found, programs: await programsFor(root, reached) };
}

// The results go to a remote: it is saved once the remote is known, and then tried without sending anything.
async function registerForRequests(ctx: ServiceContext, params: InitParams, act: Act | null, root: string, toSave: SourceSet, mainLine: string, existing: ProjectRow | undefined): Promise<InitResult> {
  const choice = await requestChoice(root, mainLine, params, existing ? deliveryOf(ctx.db, existing.projectId) : { way: 'directory' });
  // A program that is named now is tried before anything is saved; one that was chosen before stays as it is.
  const named = params.with === 'git' ? null : params.with;
  // With a token of the project's own, the trial below asks the program with it.
  if (named !== null && choice.credential === null) {
    const found = await lookForProgram(named, root, choice.remote);
    if (found.state !== 'ready') throw cannotUse(named, choice.remote.host, found.state, found.detail);
  }
  const { kind, program, ...trial } = await ctx.engine.requests.trial(root, choice);
  if (named !== null && program !== null) throw cannotUse(named, choice.remote.host, 'trouble', program);
  if (kind === 'refused' && trial.problem?.startsWith('there is no branch')) {
    throw new VigivelaError('invalid_request', `Nothing was saved: ${trial.problem}. Push it there first, or name the main line there: --main-line <branch>.`, { reason: trial.problem });
  }
  const result = registerProject(ctx, params, act, root, toSave, choice);
  ctx.engine.requests.reopen(result.projectId);
  return { ...result, remoteTrial: trial };
}

// Why `init` cannot have the requests made with the program its owner named, and what puts that right.
function cannotUse(name: ProgramName, host: string | null, state: ProgramFound['state'], detail: string | null): VigivelaError {
  const { login, install } = programFacts(name, host);
  const why =
    state === 'missing'
      ? `${name} is not installed where the service looks for programs. Install it (${install})`
      : state === 'login'
        ? `${name} is not logged in at ${host ?? 'that host'}. Run: ${login}`
        : `${(detail ?? `${name} did not answer`).replace(/[.\s]*$/, '')}. Put that right`;
  return new VigivelaError('invalid_request', `Nothing was saved: ${why}, and run init again; or leave ${name} out: git needs nothing else.`, { with: name, state });
}

function registerProject(ctx: ServiceContext, params: InitParams, act: Act | null, root: string, toSave: SourceSet, asked: DeliveryChoice | null, made: RepositoryMade | null = null): InitResult {
  const { db } = ctx;
  const now = ctx.now();
  const page = params.page === 'none' ? '' : params.page;
  const result = transaction(db, () => {
    const current = findProjectByRoot(db, root);
    if (params.keepSources && !current) throw new VigivelaError('invalid_request', `Nothing was saved: ${root} is no project yet, so it has no documents to keep.`);
    const projectId = current?.projectId ?? newProjectId();
    const replaced = current ? getSources(db, projectId) : null;
    if (current) touchProject(db, staying(db, current).projectId, now);
    else insertProject(db, projectId, root, now);
    // The place for the project's keys, made once the project is registered (in this transaction, which nothing else
    // runs beside): from then on every executor is kept out of it. It holds no key, and it never throws.
    const keyFile = prepareKeyFile(root);
    // The sources accepted, with their digests, and the set they replaced (or that they were kept), and whether this init made the key file and
    // the line of .gitignore. The act's entry comes first, in the same transaction: the new set names it.
    const deliveredBefore = deliveryOf(db, projectId);
    const delivery = asked ?? deliveredBefore;
    act?.record(
      db,
      { mode: 'accept', root, path: params.path, add: params.add, exclude: params.exclude, created: current === undefined, ...(params.keepSources ? { sourcesKept: true } : { sources: toSave, replaced }), keyFile, ...(asked ? { delivery: asked, deliveryReplaced: deliveredBefore } : {}), ...(made ? { repositoryMade: made } : {}), ...(page === null ? {} : { page }) },
      { projectId },
    );
    if (!params.keepSources) replaceSources(db, projectId, toSave, now, act?.entryId ?? null);
    if (page !== null) setPageCommand(db, projectId, page);
    // Orders that are under way stay where they are: each has its own row.
    if (JSON.stringify(delivery) !== JSON.stringify(deliveredBefore)) insertDelivery(db, { deliveryId: newId('dlv'), projectId, actId: act?.entryId ?? null, choice: delivery, chosenAt: now });
    const row = findProjectByRoot(db, root);
    if (!row) throw new Error(`Project ${projectId} vanished inside its own transaction.`);
    return { ...projectRecord(db, row, getSources(db, projectId)), created: current === undefined, keyFile, delivery };
  });
  // Rules accepted earlier may let the service deliver by itself from now on.
  if (asked) ctx.engine.tryEvaluators(result.projectId);
  return result;
}

// `begun`: for what was under way when a removal began, which the removal waits for: it is written down all the same.
export function requireProject(db: Database, where: InProject, begun = false): ProjectRow {
  if (where.projectId !== undefined) {
    const named = getProjectById(db, where.projectId);
    if (!named) throw new VigivelaError('project_not_registered', 'There is no such project here: it was removed, or never registered.', { projectId: where.projectId });
    return begun ? named : staying(db, named);
  }
  const dir = canonicalDir(where.cwd);
  const project = findEnclosingProject(db, dir);
  if (!project) {
    throw new VigivelaError(
      'project_not_registered',
      `No vigivela project contains ${dir}. Run "vigivela init" in the project root first.`,
      { cwd: dir },
    );
  }
  return begun ? project : staying(db, project);
}

// Nothing is asked of a project, or decided in it, once its removal has begun.
function staying(db: Database, project: ProjectRow): ProjectRow {
  if (isBeingRemoved(db, project.projectId)) throw new VigivelaError('project_not_registered', 'This project is being removed at this moment.', { projectId: project.projectId });
  return project;
}

export function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

// The registered checks: what the owner accepted, and the file in the project
// now. Reading the file runs nothing and changes nothing.
export function checksView(db: Database, project: ProjectRow): ChecksView {
  const accepted = latestCheckSet(db, project.projectId) ?? null;
  const file = readChecksFile(project.root);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    path: CHECKS_FILE,
    accepted,
    file,
    upToDate: file.status === 'ok' ? accepted?.digest === file.digest : file.status === 'missing' && accepted === null,
  };
}

export function handleProjectShow(ctx: ServiceContext, params: ListParams): ProjectRecord {
  const project = requireProject(ctx.db, params);
  return projectRecord(ctx.db, project, getSources(ctx.db, project.projectId));
}

export function handleChecksShow(ctx: ServiceContext, params: ListParams): ChecksView {
  return checksView(ctx.db, requireProject(ctx.db, params));
}

// The project owner accepts the checks file by the digest they reviewed. From
// then on the service may run these commands as acceptance checks, from its own
// copy: a later change to the file has no effect until it is accepted too.
// `vigivela init` never does this: registering a project grants no permission
// to run project content.
export function handleChecksAccept(ctx: Pick<ServiceContext, 'db' | 'now'>, params: ChecksAcceptParams, act: Act | null = null): ChecksView {
  const { db } = ctx;
  const project = requireProject(db, params);
  if (act) act.projectId = project.projectId;
  const file = readChecksFile(project.root);
  if (file.status === 'missing') {
    throw new VigivelaError('path_not_found', `${CHECKS_FILE} does not exist in ${project.root}.`, { path: CHECKS_FILE });
  }
  if (file.status === 'invalid') throw new VigivelaError('invalid_request', `The checks file cannot be accepted: ${file.reason}.`, { path: CHECKS_FILE });
  if (file.digest !== params.digest) {
    throw new VigivelaError(
      'checks_changed',
      `${CHECKS_FILE} is ${file.digest}, not ${params.digest}: it is not the file you reviewed. Look at it again (vigivela checks) and accept the digest shown.`,
      { path: CHECKS_FILE, reviewed: params.digest, found: file.digest },
    );
  }
  const ordersAgreedBefore = transaction(db, () => {
    // Accepting what is already in force adds nothing.
    const inForce = latestCheckSet(db, project.projectId)?.digest ?? null;
    act?.record(db, { path: CHECKS_FILE, digest: file.digest, replaced: inForce, added: inForce !== file.digest });
    if (inForce === file.digest) return [];
    const now = ctx.now();
    insertCheckSet(db, newId('cks'), project.projectId, {
      path: CHECKS_FILE,
      digest: file.digest,
      checks: file.checks,
      acceptedBy: `person:${params.requester ?? 'unknown'}`,
      acceptedAt: now,
    });
    return reachOrdersAgreedBefore(db, project.projectId, now);
  });
  return { ...checksView(db, project), ...(ordersAgreedBefore.length > 0 ? { ordersAgreedBefore } : {}) };
}

// `via` is the interface the submission was admitted through. The act's payload holds the request ID, not the request:
// its text stays in the order.
export function handleSubmit(ctx: ServiceContext, params: SubmitParams, via: Interface | null = null, act: Act | null = null): SubmissionResult | Promise<SubmissionResult> {
  const { db } = ctx;
  const project = requireProject(db, params);
  if (act) act.projectId = project.projectId;
  const delivery = deliveryOf(db, project.projectId);
  const orderId = newOrderId();
  standsAlone(params.request);
  // A request that was answered before gets its answer again, whatever became of the repository since.
  if (findRequest(db, project.projectId, params.requestId)) return placeOrder(ctx, params, via, act, project, orderId, null);
  if (delivery.way === 'directory') {
    if (params.from !== null) throw goesOnByBranch();
    return placeOrder(ctx, params, via, act, project, orderId, null);
  }
  return left(ctx, project, params.from)
    .then(() => planOrder(ctx, project.projectId, delivery, orderId))
    .then((plan) => placeOrder(ctx, params, via, act, project, orderId, plan));
}

const goesOnByBranch = (): VigivelaError =>
  new VigivelaError('invalid_request', 'Nothing was placed: the orders of this project write into the project itself, so what an earlier one made is there already. Place the order without --from.');

// Refuses an order that is to go on from one that left nothing to go on from.
export async function left(ctx: ServiceContext, project: ProjectRow, from: string | null): Promise<void> {
  if (from === null) return;
  const order = getOrder(ctx.db, project.projectId, from);
  const no = (why: string): VigivelaError => new VigivelaError('invalid_request', `Nothing was placed: ${why}`, { orderId: from });
  if (!order) throw new VigivelaError('order_not_found', `Nothing was placed: there is no order ${from} in this project to go on from.`, { orderId: from });
  if (order.state !== 'closed') throw no(`order ${from} is still open, and only a closed one can be gone on from. How it stands: vigivela status ${from}.`);
  if (orderTreeOf(ctx.db, from) === undefined) throw goesOnByBranch();
  if ((await ctx.engine.leftBy(order)) === null) throw no(`order ${from} left nothing on a branch of its own to go on from. Place the order without --from.`);
}

// An order that is placed by itself speaks of no other one: what it says of them would be dropped without a word.
function standsAlone(request: string): void {
  const { partOf, dependsOn } = relationOf(request);
  if (partOf === null && dependsOn.length === 0) return;
  throw new VigivelaError('invalid_request', `Nothing was placed: the order says under "${partOf === null ? 'Depends on' : 'Part of'}" how it stands to others. Orders of one feature are placed in one go: vigivela submit --file <form> <form>... To add it to a series that is under way: vigivela series add <series> --file <form>.`);
}

export function relationOf(request: string): Relation {
  try {
    return relationIn(request);
  } catch (error) {
    if (error instanceof FormError) throw new VigivelaError('invalid_request', `Nothing was placed. ${error.message}`);
    throw error;
  }
}

export interface OrderPlan {
  tree: NewOrderTree;
  start: OrderStart;
  remote?: ProjectRemote;
}

export type BranchDelivery = Exclude<DeliveryChoice, { way: 'directory' }>;

// Where new orders are to work: each on a branch of its own from the main line, as it is at the remote where the results
// go to one. The remote is asked once for all of them.
export async function planOrders(ctx: ServiceContext, projectId: ProjectId, delivery: BranchDelivery, orderIds: readonly OrderId[]): Promise<OrderPlan[]> {
  const { trees, requests } = ctx.engine;
  let asked: ReturnType<typeof requests.start> | undefined;
  const plans: OrderPlan[] = [];
  for (const orderId of orderIds) {
    if (delivery.way === 'branch') {
      plans.push(await trees.plan(projectId, delivery.mainLine, orderId));
      continue;
    }
    let notFetched: string | null = null;
    const { tree, start } = await trees.plan(projectId, delivery.mainLine, orderId, async (root) => {
      const found = await (asked ??= requests.start(root, delivery));
      notFetched = found.notFetched;
      return found.commit;
    });
    plans.push({ tree, start: { ...start, notFetched }, remote: delivery.remote });
  }
  return plans;
}

export async function planOrder(ctx: ServiceContext, projectId: ProjectId, delivery: BranchDelivery, orderId: OrderId): Promise<OrderPlan> {
  const [plan] = await planOrders(ctx, projectId, delivery, [orderId]);
  if (plan === undefined) throw new Error('An order without a plan.');
  return plan;
}

function placeOrder(
  ctx: ServiceContext,
  params: SubmitParams,
  via: Interface | null,
  act: Act | null,
  project: ProjectRow,
  orderId: OrderId,
  plan: OrderPlan | null,
): SubmissionResult {
  const { db } = ctx;
  const paramsDigest = digest(['order.submit', params.request, ...(params.from === null ? [] : [['from', params.from]])]);

  const result = transaction(db, () => {
    const prior = findRequest(db, project.projectId, params.requestId);
    if (prior) {
      if (prior.operation !== 'order.submit' || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError(
          'request_id_conflict',
          `Request ID ${params.requestId} was already used for a different request in this project.`,
          { requestId: params.requestId },
        );
      }
      const replayed = JSON.parse(prior.response) as SubmissionResult;
      act?.record(db, { requestId: params.requestId, replayed: true }, { orderId: replayed.orderId });
      return replayed;
    }

    const now = ctx.now();
    const response = putOrder(db, project, { orderId, request: params.request, requester: params.requester, via, continues: params.from as OrderId | null }, plan, now);
    act?.record(db, { requestId: params.requestId }, { orderId });
    recordRequest(db, project.projectId, params.requestId, 'order.submit', paramsDigest, JSON.stringify(response), now);
    return response;
  });
  ctx.engine.kick(result.orderId);
  return result;
}

// Put an order that stands alone on record, with its place in the repository. Call inside transaction().
export function putOrder(db: Database, project: ProjectRow, from: { orderId: OrderId; request: string; requester: string | null; via: Interface | null; continues?: OrderId | null }, plan: OrderPlan | null, now: string): SubmissionResult {
  const order = receiveOrder(db, { ...from, projectId: project.projectId }, now);
  if (plan) insertOrderTree(db, plan.tree);
  if (plan?.remote) insertOrderRequest(db, order.orderId, plan.remote);
  const notFound = notInProject(project.root, from.request);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: order.projectId,
    orderId: order.orderId,
    revision: order.revision,
    stateVersion: order.stateVersion,
    state: order.state,
    ...(plan ? { startsFrom: plan.start } : {}),
    ...(order.continues === null ? {} : { continues: order.continues }),
    ...(notFound.length > 0 ? { notFound } : {}),
  };
}

// Put a new order on record. Call inside transaction().
export function receiveOrder(db: Database, from: { orderId: OrderId; projectId: ProjectId; requester: string | null; request: string; via: Interface | null; continues?: OrderId | null }, now: string): NewOrder {
  const order: NewOrder = {
    orderId: from.orderId,
    projectId: from.projectId,
    revision: 1,
    stateVersion: 1,
    state: 'received',
    sourceKind: 'direct',
    // The page places no orders.
    sourceInterface: from.via === 'plugin' ? 'plugin' : 'cli',
    requester: from.requester,
    originalRequest: from.request,
    continues: from.continues ?? null,
    createdAt: now,
    updatedAt: now,
  };
  insertOrder(db, order);
  return order;
}

// The paths a form says are not to be touched that the project does not have.
export const notInProject = (root: string, request: string): string[] => pathsNotToTouch(request).filter((path) => !existsSync(join(root, path)));

// The project's executor was taken away while the order was under way.
function executorTakenAway(then: string): { waiting: Waits | null; nextAction: NextAction } {
  return {
    waiting: { cause: 'executor_not_chosen', detail: 'No executor is chosen for the project any more, so the order waits where it is.' },
    nextAction: { actor: 'person', description: `Choose an executor (vigivela config). ${then} as soon as one is chosen.` },
  };
}

// Who does what, with the attempt and the start where one is under way; without them between its end and the next state.
function workerDoes(ctx: StatusContext, row: OrderRow, purpose: 'intake' | 'execute', doing: string): string {
  const open = openAttempt(ctx.db, row.orderId, row.revision, purpose);
  const name = open?.executor ?? ctx.engine.executorFor(row.projectId)?.name ?? 'the executor';
  return `${capitalized(executorName(name))} is ${doing}${open ? ` (attempt ${open.number}, ${startedWords(open.startedAt, ctx.now())})` : ''}.`;
}
function roleDoes(ctx: StatusContext, row: OrderRow, purpose: RolePurpose, role: string, doing: string): string {
  const open = openRoleCall(ctx.db, row.orderId, purpose);
  return open ? `The ${role} (${executorName(open.executor)}) is ${doing} (${startedWords(open.startedAt, ctx.now())}).` : `The ${role} is ${doing}.`;
}

// What the order waits for and who acts next, from its state and pending decision.
export function describeState(
  ctx: StatusContext,
  row: OrderRow,
): { waiting: Waits | null; nextAction: NextAction } {
  const id = row.orderId;
  const at = `--at ${row.stateVersion}`;
  const pending = row.pendingDecision;
  const cancel = `vigivela cancel ${id} "<reason>" ${at}`;
  const inSeries = seriesWait(ctx.db, row);
  if (inSeries) return { waiting: inSeries.waiting, nextAction: inSeries.person === null ? { actor: 'service', description: inSeries.service } : { actor: 'person', description: inSeries.person } };
  const chosenName = (): string => executorName(ctx.engine.executorFor(row.projectId)?.name ?? 'the executor');
  // The order's own directory is made first; with many installed packages that takes a while.
  if ((row.state === 'received' || row.state === 'draft') && ctx.engine.executorFor(row.projectId) && orderTreeOf(ctx.db, id)?.readyAt === null) {
    return { waiting: null, nextAction: { actor: 'service', description: "Make the order's own copy of the project." } };
  }
  switch (row.state) {
    case 'received':
      if (!ctx.engine.executorFor(row.projectId)) {
        return {
          waiting: {
            cause: 'intake_not_started',
            detail: 'The request is saved. No executor is chosen for the project, so its work order is not drafted yet.',
          },
          nextAction: { actor: 'person', description: 'Choose an executor (vigivela config); the work order is drafted as soon as one is chosen.' },
        };
      }
      return {
        waiting: { cause: 'intake_not_started', detail: 'The request is saved. Its work order is not drafted yet.' },
        nextAction: { actor: 'service', description: `Have ${chosenName()} draft the work order from the request.` },
      };
    case 'draft':
      if (!ctx.engine.executorFor(row.projectId)) return executorTakenAway('The draft goes on');
      if (row.step === 'negotiate') return { waiting: null, nextAction: { actor: 'executor', description: roleDoes(ctx, row, 'negotiate', 'evaluator', 'reviewing the draft before work starts') } };
      return { waiting: null, nextAction: { actor: 'executor', description: workerDoes(ctx, row, 'intake', 'drafting the work order from the request') } };
    case 'waiting_for_person':
      if (pending?.kind === 'answer_question') {
        return {
          waiting: row.waiting,
          nextAction: { actor: 'person', description: `Answer the question: vigivela reply ${id} "<answer>" ${at}` },
        };
      }
      if (pending?.kind === 'approve_revision') {
        return {
          waiting: row.waiting,
          nextAction: { actor: 'person', description: `Read the work order (revision ${pending.revision}), then start the work with vigivela approve ${id} ${at}, or close the order with ${cancel}.` },
        };
      }
      if (pending?.kind === 'approve_change') {
        const approve = pending.commands.includes('approve') ? `vigivela approve ${id} ${at} to make it the agreement, ` : '';
        return {
          waiting: row.waiting,
          nextAction: {
            actor: 'person',
            description: `Review the proposed revision ${pending.revision} (changes ${pending.changed.join(', ')}): ${approve}vigivela return ${id} "<reason>" ${at} to keep revision ${pending.fromRevision}, or ${cancel} to close the order.`,
          },
        };
      }
      if (pending?.kind === 'judge_criteria') {
        return {
          waiting: row.waiting,
          nextAction: {
            actor: 'person',
            description: `Judge ${pending.criteria.join(', ') || 'the result as a whole'} on the files that were checked: vigivela approve ${id} ${at}, or vigivela return ${id} "<reason>" ${at}. If the files changed since the review, vigivela retry ${id} ${at} reviews them again as they are now.${orderTreeOf(ctx.db, id) ? ` To try the result first: vigivela open ${id}.` : ''}`,
          },
        };
      }
      if (pending?.kind === 'take_in') {
        const request = orderRequestOf(ctx.db, id);
        const tree = orderTreeOf(ctx.db, id);
        const series = joinedSeries(ctx.db, id);
        if (request && tree) {
          // From what is on record now, which a look at the remote may have changed since the order began to wait.
          const waiting = requestWait(tree, request, filesOf(ctx.db, row), passedWords(ctx.db, row));
          const { requests } = ctx.engine;
          return {
            waiting,
            nextAction: {
              actor: waiting.cause === 'push_waits' ? 'service' : 'person',
              description: requestNext(waiting.cause, { orderId: id, at, row: request, mainLine: tree.mainLine, branch: tree.goesTo, looksByItself: requests.looksByItself(row.projectId), hasToken: requests.hasToken(row.projectId), commands: pending.commands, series }),
            },
          };
        }
        return {
          waiting: row.waiting,
          nextAction: {
            actor: 'person',
            description: `Look at the result if you like (vigivela open ${id}), then vigivela take ${id} ${at} to bring it into ${pending.mainLine} on this machine, ${series === null ? `vigivela return ${id} "<reason>" ${at} to have it worked on again, or ${cancel}` : inSeriesInstead(series)}.`,
          },
        };
      }
      return { waiting: row.waiting, nextAction: { actor: 'person', description: 'Decide on the pending item.' } };
    case 'queued': {
      const chosen = ctx.engine.executorFor(row.projectId);
      if (!chosen) return executorTakenAway('The work starts');
      const granted = ctx.engine.authorizedElsewhere(row);
      if (granted !== null) {
        return {
          waiting: {
            cause: 'executor_not_authorized',
            detail: `The order was authorized for ${granted}, and the project is now worked by ${chosen.name}. An authorization is for one executor, because who pays may differ; the order waits where it is.`,
          },
          nextAction: {
            actor: 'person',
            description: `Choose ${granted} again (vigivela config): the work goes on as soon as it is chosen. To have ${chosen.name} do the work instead, cancel this order (vigivela cancel ${id} "<reason>" ${at}) and submit the request again.`,
          },
        };
      }
      return { waiting: null, nextAction: { actor: 'service', description: `Have ${chosenName()} start on the work.` } };
    }
    case 'running':
      // Taken away while the work was under way: the run goes on to its end, and nothing takes the order further after it.
      if (!ctx.engine.executorFor(row.projectId) && !ctx.engine.atWork(id)) return executorTakenAway('The work goes on');
      if (row.step === 'deliver') {
        const request = orderRequestOf(ctx.db, id);
        return { waiting: null, nextAction: { actor: 'service', description: `Commit the accepted result on the order's branch${request ? ` and send it to ${placeWord(request.remote)}` : ''}.` } };
      }
      return {
        waiting: null,
        nextAction: {
          actor: 'executor',
          description:
            row.step === 'resolve'
              ? roleDoes(ctx, row, 'resolve', 'resolver', 'working out how the order can go on')
              : row.step === 'arbitrate'
                ? roleDoes(ctx, row, 'arbitrate', 'arbiter', 'deciding on the change to the agreement')
                : workerDoes(ctx, row, 'execute', 'working on the order'),
        },
      };
    case 'review': {
      if (!ctx.engine.executorFor(row.projectId) && !ctx.engine.atWork(id)) return executorTakenAway('The review goes on');
      const judging = openRoleCall(ctx.db, id, 'judge') ? ` ${roleDoes(ctx, row, 'judge', 'evaluator', 'judging it')}` : '';
      return { waiting: null, nextAction: { actor: 'service', description: `Check the result against every criterion.${judging}` } };
    }
    case 'waiting_for_executor':
    case 'waiting_for_retry': {
      // The service retries by itself where the rules let it; a person may still decide earlier.
      const block = listOpenBlocks(ctx.db, row.orderId).find((b) => b.resumeAt !== null && b.waitVersion === row.stateVersion);
      const resumeAt = block?.resumeAt;
      if (resumeAt) {
        const passes = block.facts.passes !== undefined;
        const how = passes ? `The limit of a subscription passes by itself: the service tries again at ${resumeAt}.` : `The service retries by itself at ${resumeAt}.`;
        return {
          // The time is on the block, not in the stored reason: it is shown only while the retry is pending.
          waiting: row.waiting ? { ...row.waiting, detail: `${row.waiting.detail}${passes && !/[.!?]$/.test(row.waiting.detail) ? '.' : ''} ${how}` } : row.waiting,
          nextAction: { actor: 'service', description: `Retry the call by itself at ${resumeAt}${passes ? ', in case the limit has passed' : ''}. To decide earlier: vigivela retry ${id} ${at}, or vigivela fail ${id} "<reason>" ${at}.` },
        };
      }
      // Where the retry is a person's and the executor named the end of the limit, that person reads it.
      const ends = listOpenBlocks(ctx.db, row.orderId).find((b) => b.facts.passes?.until)?.facts.passes?.until;
      const endsSaid = ends ? `The limit ends at ${ends}; retry after it.` : '';
      const endsDetail = (w: typeof row.waiting): typeof row.waiting => (w && ends ? { ...w, detail: `${w.detail}${/[.!?]$/.test(w.detail) ? '' : '.'} ${endsSaid}` } : w);
      if (row.state === 'waiting_for_executor') {
        return {
          waiting: endsDetail(row.waiting),
          nextAction: { actor: 'person', description: `${endsSaid ? `${endsSaid} ` : ''}Make ${chosenName()} available again, then vigivela retry ${id} ${at}, or close the order with vigivela fail ${id} "<reason>" ${at} or ${cancel}.` },
        };
      }
      return {
        waiting: endsDetail(row.waiting),
        nextAction: { actor: 'person', description: `${endsSaid ? `${endsSaid} ` : ''}Resolve the cause, then vigivela retry ${id} ${at}, or close it with vigivela fail ${id} "<reason>" ${at}.` },
      };
    }
    case 'blocked': {
      // Not every block can be retried: a token limit of the agreement that is used up stays used up.
      const retry = row.pendingDecision?.commands.includes('retry') === true;
      return {
        waiting: row.waiting,
        nextAction: {
          actor: 'person',
          description: retry && row.waiting?.cause === 'limit_reached' && row.step === 'execute'
            ? `Give it one more attempt: vigivela retry ${id} ${at} (--attempts <n> for more), or close it with vigivela fail ${id} "<reason>" ${at}.`
            : retry
            ? `Resolve the cause, then vigivela retry ${id} ${at}, or close it with vigivela fail ${id} "<reason>" ${at}.`
            : `The order cannot go on as it is: close it with vigivela fail ${id} "<reason>" ${at}, or ${cancel}.`,
        },
      };
    }
    case 'closed':
      return { waiting: null, nextAction: { actor: 'person', description: `Read the closure report: vigivela report ${id}` } };
  }
}

// An order as a wait for its owner: what it waits for, or null where the next step is not theirs.
export interface OwnerWait {
  orderId: string;
  state: OrderState;
  decision: PendingDecision['kind'] | null;
  cause: string | null;
}

export function ownerWaitOf(ctx: StatusContext, row: OrderRow): OwnerWait | null {
  const { waiting, nextAction } = describeState(ctx, row);
  if (!waitsForOwner({ state: row.state, nextAction })) return null;
  return { orderId: row.orderId, state: row.state, decision: row.pendingDecision?.kind ?? null, cause: waiting?.cause ?? null };
}

// The open orders of every project that wait for their owner now.
export function ordersWaiting(ctx: StatusContext): OrderRow[] {
  return listOpenOrderIds(ctx.db).flatMap((id) => {
    const row = getOrderById(ctx.db, id);
    return row && ownerWaitOf(ctx, row) !== null ? [row] : [];
  });
}

// The pending decision as a person reads it. A block and a question come with
// a brief: what stopped the order, what was tried, and each command with the
// state version it applies to. It is computed here and never stored.
function pendingWithBrief(ctx: ServiceContext, row: OrderRow): PendingDecision | null {
  const pending = row.pendingDecision;
  if (!pending || (pending.kind !== 'resolve_block' && pending.kind !== 'answer_question')) return pending;
  const blocks = listBlocks(ctx.db, row.orderId);
  // The block the order waits on: the open one, not of the work loop, that something happened to last.
  const latest = (b: { steps: { at: string }[] }): string => b.steps.at(-1)?.at ?? '';
  const block =
    blocks
      .filter((b) => b.endedAt === null && !isWorkLoop(b))
      .sort((a, b) => latest(a).localeCompare(latest(b)))
      .at(-1) ?? null;
  const takenOver = block ? blocks.filter((b) => b.supersededBy === block.blockId) : [];
  return { ...pending, brief: briefFor({ orderId: row.orderId, stateVersion: row.stateVersion, step: row.step, branch: orderTreeOf(ctx.db, row.orderId)?.branch ?? null }, pending, block, takenOver) };
}

export function orderView(ctx: ServiceContext, row: OrderRow): OrderView {
  const { waiting, nextAction } = describeState(ctx, row);
  const pending = pendingWithBrief(ctx, row);
  const question = pending?.kind === 'answer_question' ? getQuestion(ctx.db, pending.questionId) : undefined;
  return {
    orderId: row.orderId,
    revision: row.revision,
    stateVersion: row.stateVersion,
    state: row.state,
    source: { kind: row.sourceKind, interface: row.sourceInterface, requester: row.requester },
    originalRequest: row.originalRequest,
    waiting,
    pendingQuestion: question ? { questionId: question.questionId, text: question.text, expectedDecision: question.expectedDecision, ...(question.choices ? { choices: question.choices } : {}), ...(question.textIn ? { textIn: question.textIn } : {}) } : null,
    pendingDecision: pending,
    outcome: row.outcome,
    nextAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...withSeries(ctx.db, row.orderId),
  };
}

// Who may do the large work of an order: the owner's choice, or the test executor that works every project. Null where
// neither is there.
function largeChoice(ctx: ServiceContext, row: OrderRow): Parameters<typeof largeWork>[3] {
  const working = ctx.engine.executorFor(row.projectId);
  const choice = projectChoice(ctx.db, row.projectId);
  const chosen = choice !== null && choice.executor === working?.name;
  return { allowed: chosen ? choice.strongerWork : working ? working.stronger !== undefined : null, choice: chosen ? choice : null, closed: row.state === 'closed' };
}

export function statusOf(ctx: ServiceContext, row: OrderRow): OrderStatus {
  const revision = getRevision(ctx.db, row.orderId, row.revision);
  const grant = latestAuthorization(ctx.db, row.orderId, row.revision) ?? null;
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: row.projectId,
    ...orderView(ctx, row),
    workOrder: revision ? { ...revision.workOrder, authorization: grant } : null,
    latestReview: listReviews(ctx.db, row.orderId, row.revision).at(-1) ?? null,
    proposedWorkOrder: row.pendingDecision?.kind === 'approve_change' ? (getRevision(ctx.db, row.orderId, row.pendingDecision.revision)?.workOrder ?? null) : null,
    blocks: listBlocks(ctx.db, row.orderId).map(blockRecord),
    rejectedAnswers: rejectedAnswerViews(ctx.db, row.orderId),
    place: placeOf(ctx.db, row.orderId),
    ...(row.continues === null ? {} : { continues: row.continues }),
    ...withWorkedBy(ctx.db, row.orderId),
    ...largeWork(ctx.db, row.orderId, revision?.workOrder.workKind, largeChoice(ctx, row)),
  };
}

// The kept answers of every attempt of the order. A response that does not parse, or an entry of another shape, is skipped.
function rejectedAnswerViews(db: Database, orderId: string): RejectedAnswerView[] {
  const views: RejectedAnswerView[] = [];
  for (const a of listOrderAttemptResponses(db, orderId)) {
    if (!a.response) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(a.response);
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const { kind, rejectedAnswers } = parsed as { kind?: unknown; rejectedAnswers?: unknown };
    if (!Array.isArray(rejectedAnswers)) continue;
    for (const entry of rejectedAnswers) {
      if (typeof entry !== 'object' || entry === null) continue;
      const { reason, answer } = entry as { reason?: unknown; answer?: unknown };
      if (typeof reason !== 'string' || typeof answer !== 'string') continue;
      views.push({ attemptId: a.attemptId, revision: a.revision, purpose: a.purpose, number: a.number, at: a.endedAt ?? '', corrected: kind !== 'error' && kind !== 'unavailable', reason, answer });
    }
  }
  return views;
}

// Every registered project and how its orders stand.
export function handleProjectsList(ctx: ServiceContext): ProjectList {
  return { schemaVersion: SCHEMA_VERSION, projects: listProjects(ctx.db).map((project) => projectSummary(ctx, project)) };
}

// Whether an order waits for its owner, is under way, or how it ended.
export const standsOf = (ctx: ServiceContext, row: OrderRow): NonNullable<ProjectSummary['last']>['stands'] => row.outcome ?? (ownerWaitOf(ctx, row) === null ? 'working' : 'waiting');
export const calledOf = (db: Database, row: OrderRow): string => nameOf(getRevision(db, row.orderId, row.revision)?.workOrder, row.originalRequest);

export function projectSummary(ctx: ServiceContext, project: ProjectRow): ProjectSummary {
  const rows = listOrders(ctx.db, project.projectId);
  const orders = { total: rows.length, waiting: 0, working: 0, succeeded: 0, failed: 0, cancelled: 0 };
  for (const row of rows) orders[standsOf(ctx, row)] += 1;
  const last = rows[0];
  const delivery = deliveryOf(ctx.db, project.projectId);
  const remote = delivery.way === 'request' ? delivery.remote : null;
  return {
    projectId: project.projectId,
    root: project.root,
    missing: !existsSync(project.root),
    delivery: { way: delivery.way, service: remote?.service ?? null, host: remote?.host ?? null, path: remote?.path ?? null },
    executor: ctx.executors.fixed?.name ?? choiceView(latestExecutorChoice(ctx.db, project.projectId))?.executor ?? null,
    orders,
    last: last ? { orderId: last.orderId, called: calledOf(ctx.db, last), stands: standsOf(ctx, last), createdAt: last.createdAt, closedAt: last.closedAt } : null,
  };
}

// Before an order is shown: a look at the remote for those whose request waits to be merged. Nothing to look at takes no time.
export async function lookFirst(ctx: ServiceContext, params: ListParams & { orderId?: string }): Promise<void> {
  const project = params.projectId === undefined ? findEnclosingProject(ctx.db, canonicalDir(params.cwd)) : getProjectById(ctx.db, params.projectId);
  if (!project) return;
  await ctx.watched.refresh(listOrders(ctx.db, project.projectId).filter((row) => row.state !== 'closed' && (params.orderId === undefined || row.orderId === params.orderId)));
}

export function handleList(ctx: ServiceContext, params: ListParams): OrderList {
  const project = requireProject(ctx.db, params);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    orders: listOrders(ctx.db, project.projectId).map((row) => orderView(ctx, row)),
  };
}

export function handleStatus(ctx: ServiceContext, params: StatusParams): OrderStatus {
  const project = requireProject(ctx.db, params);
  const row = getOrder(ctx.db, project.projectId, params.orderId);
  if (!row) {
    throw new VigivelaError('order_not_found', `No order ${params.orderId} in this project.`, {
      projectId: project.projectId,
    });
  }
  return statusOf(ctx, row);
}

export function requireOrder(ctx: ServiceContext, where: InProject, orderId: string): OrderRow {
  const project = requireProject(ctx.db, where);
  const row = getOrder(ctx.db, project.projectId, orderId);
  if (!row) throw new VigivelaError('order_not_found', `No order ${orderId} in this project.`, { projectId: project.projectId });
  return row;
}

// What still stands between an open order and its closure.
function remainingFor(ctx: ServiceContext, row: OrderRow): string[] {
  const remaining: string[] = [];
  if (row.waiting) remaining.push(`${row.waiting.cause}: ${row.waiting.detail}`);
  const revision = getRevision(ctx.db, row.orderId, row.revision);
  if (!revision) {
    remaining.push('Intake has not produced a work order yet.');
    return remaining;
  }
  if (revision.status !== 'approved') remaining.push(`Revision ${row.revision} of the work order is not approved yet.`);
  const latest = listReviews(ctx.db, row.orderId, row.revision).at(-1);
  for (const criterion of revision.workOrder.criteria) {
    const result = latest?.criteria.find((c) => c.criterionId === criterion.id)?.result;
    if (result !== 'pass') remaining.push(`Criterion ${criterion.id} (${criterion.expected}): ${result ?? 'not checked yet'}.`);
  }
  return remaining;
}

export function handleReport(ctx: ServiceContext, params: StatusParams): ReportView {
  const row = requireOrder(ctx, params, params.orderId);
  const stored = getReport(ctx.db, row.orderId) ?? null;
  // A report stored before the journal names no act on its interventions.
  const report = stored && { ...stored, interventions: { ...stored.interventions, events: stored.interventions.events.map((i) => ({ ...i, act: i.act ?? null, caller: i.caller ?? null })) } };
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: row.projectId,
    orderId: row.orderId,
    revision: row.revision,
    stateVersion: row.stateVersion,
    state: row.state,
    report,
    remaining: report ? [] : remainingFor(ctx, row),
    nextAction: describeState(ctx, row).nextAction,
    observations: listObservations(ctx.db, row.orderId),
    place: placeOf(ctx.db, row.orderId),
  };
}

// What each call of an order was sent and what the agent did on the way: each run of its attempts and role calls, in
// time order, with the text it was sent (masked, each context document in place of its path and digest) or where the
// bound of the store removed it, its way, and the steps past the call's bound. A read: no token, no journal entry.
export function handleCalls(ctx: ServiceContext, params: StatusParams): OrderCallsView {
  const row = requireOrder(ctx, params, params.orderId);
  return { schemaVersion: SCHEMA_VERSION, projectId: row.projectId, orderId: row.orderId, runs: readOrderCalls(ctx.db, row.orderId) };
}

// Evidence found later: a defect a passing review missed, a result a failing
// review wrongly rejected, or a measurement for a requested impact study. It
// is stored next to the report, which itself never changes.
//
// A missed defect either names the criterion that passed although the defect
// was there, or names none: no criterion covered it. The second kind is a gap
// in the agreed criteria, and it is recorded against the acceptance as a whole.
// The act's payload leaves the note out: it is kept with the observation.
export function handleObserve(ctx: ServiceContext, params: ObserveParams, act: Act | null = null): ObservationResult {
  const { db } = ctx;
  if (act) act.orderId = params.orderId;
  const project = requireProject(db, params);
  if (act) act.projectId = project.projectId;
  const said = { requestId: params.requestId, kind: params.kind, reviewId: params.reviewId, criterionId: params.criterionId, value: params.value };
  const paramsDigest = digest(['order.observe', params.orderId, params.kind, params.reviewId, params.criterionId, params.value, params.note]);
  return transaction(db, () => {
    const prior = findRequest(db, project.projectId, params.requestId);
    if (prior) {
      if (prior.operation !== 'order.observe' || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError('request_id_conflict', `Request ID ${params.requestId} was already used for a different request in this project.`, {
          requestId: params.requestId,
        });
      }
      act?.record(db, { ...said, replayed: true });
      return { held: false, ...(JSON.parse(prior.response) as Observation) };
    }
    const row = requireOrder(ctx, params, params.orderId);
    const invalid = (message: string): VigivelaError => new VigivelaError('invalid_request', message);
    let reviewId = params.reviewId;
    if (params.kind === 'impact_measurement') {
      const study = getRevision(db, row.orderId, row.revision)?.workOrder.impactStudy;
      if (!study) throw invalid(`Order ${row.orderId} has no impact study to measure.`);
      if (row.state !== 'closed') throw invalid('Impact is measured after delivery; the order is still open.');
      if (params.value === null) throw invalid('An impact measurement needs a value.');
    } else if (params.kind === 'missed_defect' && params.criterionId === null) {
      // The acceptance that let the defect through is the final review of an
      // order delivered as succeeded. An open, failed or cancelled order accepted nothing.
      const final = row.outcome === 'succeeded' ? (getReport(db, row.orderId)?.finalReview ?? null) : null;
      if (!final) {
        throw invalid(
          row.state === 'closed'
            ? `A fault is counted for an order that was taken in. Order ${row.orderId} is closed as ${row.outcome}: nothing of it was taken in, so there is nothing to count.`
            : row.pendingDecision?.kind === 'take_in' || row.pendingDecision?.kind === 'judge_criteria'
              ? `A fault is counted once an order was taken in, and order ${row.orderId} still waits for you. To have it put right: vigivela return ${row.orderId} "<what is wrong>" --at ${row.stateVersion}`
              : `A fault is counted once an order was taken in, and order ${row.orderId} is still open: vigivela status ${row.orderId}`,
        );
      }
      if (reviewId !== null && reviewId !== final.reviewId) {
        throw invalid(`A missed defect that no criterion covered belongs to the final review of order ${row.orderId} (${final.reviewId}), not to ${reviewId}.`);
      }
      reviewId = final.reviewId;
    } else {
      if (params.reviewId === null || params.criterionId === null) {
        throw invalid(params.kind === 'false_rejection' ? 'A false rejection names a review and a criterion.' : 'A missed defect on a criterion names the review that passed it.');
      }
      const review = listReviews(db, row.orderId).find((r) => r.reviewId === params.reviewId);
      const result = review?.criteria.find((c) => c.criterionId === params.criterionId)?.result;
      if (!review || !result) throw invalid(`Review ${params.reviewId} of order ${row.orderId} has no criterion ${params.criterionId}.`);
      const expected = params.kind === 'missed_defect' ? 'pass' : 'fail';
      if (result !== expected) {
        throw invalid(`A ${params.kind.replace('_', ' ')} applies to a criterion that was judged ${expected}; ${params.criterionId} was ${result}.`);
      }
    }
    const now = ctx.now();
    const observation: Observation = {
      observationId: newId('obs'),
      orderId: row.orderId,
      kind: params.kind,
      reviewId,
      criterionId: params.criterionId,
      value: params.value,
      note: params.note,
      actor: `person:${params.requester ?? 'unknown'}`,
      observedAt: now,
    };
    insertObservation(db, observation);
    act?.record(db, { ...said, observationId: observation.observationId });
    let held = false;
    if (params.kind !== 'impact_measurement') {
      // The look at a marked order: a finding replaces `nothing` and nothing else.
      recordLook(db, row.orderId, params.kind, now, true);
      // A defect on an order the evaluator accepted holds the accept gate, marked or not (J14). Where results are delivered with
      // nobody asked it is only counted: every order there was looked at twice, and the owner could not judge in their place.
      if (params.kind === 'missed_defect' && !ctx.engine.deliversByItself(row) && listSystemDecisions(db, row.orderId).some((d) => d.gate === 'accept' && d.mode === 'auto' && d.verdict === 'allow')) {
        held = true;
        insertHold(db, {
          schemaVersion: SCHEMA_VERSION,
          holdId: newId('hld'),
          projectId: row.projectId,
          gate: 'accept',
          reason: `A person recorded a missed defect on order ${row.orderId}, which the evaluator accepted.`,
          cause: { kind: 'missed_defect', orderId: row.orderId, observationId: observation.observationId },
          heldAt: now,
        });
      }
    }
    recordRequest(db, project.projectId, params.requestId, 'order.observe', paramsDigest, JSON.stringify({ ...observation, held }), now);
    return { ...observation, held };
  });
}

// --- The sampled audit ----------------------------------------------------------------

function auditEntry(ctx: ServiceContext, audit: Audit): AuditEntry {
  const row = getOrder(ctx.db, audit.projectId, audit.orderId);
  const final = getReport(ctx.db, audit.orderId)?.finalReview ?? null;
  return { ...audit, closedAt: row?.closedAt ?? null, acceptedBy: final?.criteria.some((c) => c.reviewer.startsWith('evaluator:')) ? 'evaluator' : 'no_judgment' };
}

export function handleAuditsShow(ctx: ServiceContext, params: CanariesParams): AuditsView {
  const project = canaryProject(ctx.db, params);
  return { schemaVersion: SCHEMA_VERSION, projectId: project.projectId, audits: listOpenAudits(ctx.db, project.projectId).map((a) => auditEntry(ctx, a)) };
}

// A person looked at a marked order and found nothing.
export function handleAuditsDone(ctx: ServiceContext, params: AuditsDoneParams, act: Act | null = null): AuditEntry {
  if (act) act.orderId = params.orderId;
  const project = canaryProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  return transaction(ctx.db, () => {
    if (!getOrder(ctx.db, project.projectId, params.orderId)) throw new VigivelaError('order_not_found', `No order ${params.orderId} in this project.`, { projectId: project.projectId });
    const audit = getAudit(ctx.db, params.orderId);
    if (!audit) throw new VigivelaError('invalid_request', `${params.orderId} is not marked for an audit.`, { orderId: params.orderId });
    if (audit.finding !== null) throw new VigivelaError('invalid_request', `${params.orderId} was already looked at: ${audit.finding}.`, { orderId: params.orderId, finding: audit.finding });
    recordLook(ctx.db, params.orderId, 'nothing', ctx.now(), false);
    act?.record(ctx.db, { orderId: params.orderId, finding: 'nothing' });
    const done = getAudit(ctx.db, params.orderId);
    if (!done) throw new Error(`The audit of ${params.orderId} is gone.`);
    return auditEntry(ctx, done);
  });
}

// --- Executors ------------------------------------------------------------------------

// What stands between the chosen executor and the project's orders, in words.
// What to say of a switch for another model that does nothing as the choice stands.
function idleNotes(choice: ExecutorChoice): string[] {
  return (['lighter', 'stronger'] as const).flatMap((which) => {
    if (!choice[`${which}Work`]) return [];
    const why = idleSwitch(which, choice.executor, choice.model, choice.planningModel);
    return why === null ? [] : [idleWords(which, why, choice.model)];
  });
}

export function configView(ctx: ServiceContext, project: ProjectRow, connections: Connections): ConfigView {
  const choice = projectChoice(ctx.db, project.projectId);
  const notes: string[] = [];
  const fixed = ctx.executors.fixed;
  if (fixed) notes.push(`The service runs with the test executor "${fixed.name}", which works the orders of every project; a chosen executor is not used.`);
  if (choice && !fixed) notes.push(...idleNotes(choice));
  notes.push(...choiceProblems(ctx.engine, choice, connections).map((p) => p.note));
  return { schemaVersion: SCHEMA_VERSION, projectId: project.projectId, connections: connections.list, executor: choice, delivery: deliveryOf(ctx.db, project.projectId), page: project.page, containment: ctx.health.containment, notes };
}

export async function handleConfigShow(ctx: ServiceContext, params: InProject): Promise<ConfigView> {
  const project = requireProject(ctx.db, params);
  return configView(ctx, project, await ctx.executors.connections(project.projectId));
}

// The project's owner chooses the executor that works its orders, having seen
// who pays for it. The choice records that billing source: a call is not
// started on another one. "none" takes the executor away; orders then wait
// where they are.
export async function handleConfigExecutor(ctx: ServiceContext, params: ConfigExecutorParams, act: Act | null = null): Promise<ConfigView> {
  const project = requireProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  // The page shows no key and names none: it may send back the place that is set already.
  if (act?.via === 'page' && params.credential !== null && params.credential !== (choiceView(latestExecutorChoice(ctx.db, project.projectId))?.credential ?? null)) {
    throw new VigivelaError('invalid_request', 'Where a key is kept is named in a terminal: vigivela config executor <name> --credential <store>:<name>.');
  }
  const connections = await ctx.executors.connections(project.projectId);
  const chosenBy = `person:${params.requester ?? 'unknown'}`;
  // The choice as the person made it: a key by its reference only.
  const said = { executor: params.executor, billing: params.billing, model: params.model, credential: params.credential, maxTokens: params.maxTokens, maxAttempts: params.maxAttempts, callTimeoutSeconds: params.callTimeoutSeconds, ...(params.planningModel ? { planningModel: params.planningModel } : {}), ...(params.lighterWork ? { lighterWork: true } : {}), ...(params.strongerWork ? { strongerWork: true } : {}) };
  if (params.executor === 'none') {
    transaction(ctx.db, () => {
      const had = choiceView(latestExecutorChoice(ctx.db, project.projectId)) !== null;
      act?.record(ctx.db, { ...said, changed: had });
      if (!had) return;
      insertExecutorChoice(ctx.db, { choiceId: newId('exc'), projectId: project.projectId, executor: 'none', settings: null, chosenBy, chosenAt: ctx.now() });
    });
    return configView(ctx, project, connections);
  }
  const { settings } = await agreedChoice(ctx, params, project.root, connections);
  transaction(ctx.db, () => {
    act?.record(ctx.db, { ...said, changed: true });
    insertExecutorChoice(ctx.db, { choiceId: newId('exc'), projectId: project.projectId, executor: params.executor, settings, chosenBy, chosenAt: ctx.now() });
  });
  // Orders that waited for an executor to be chosen start now.
  ctx.engine.executorChanged(project.projectId);
  ctx.engine.tryEvaluators(project.projectId);
  // The model API is asked again: its key was just agreed to and may be the first one it can use.
  return configView(ctx, project, params.executor === MODEL_API ? await ctx.executors.connections(project.projectId) : connections);
}

// What the owner agrees to with a choice of executor, checked against what the
// service finds on this machine: the same for the choice of a project and for
// the machine's default (`projectRoot` is null there: no project's own key file
// can be named). Returns the settings to keep, or throws the reason the choice
// is refused. A key is read to see that it can be, and dropped at once.
export async function agreedChoice(
  ctx: ServiceContext,
  params: ExecutorChoiceParams,
  projectRoot: string | null,
  connections: Connections,
): Promise<{ executor: string; settings: ChoiceSettings }> {
  const limits = {
    budget: { maxTokens: params.maxTokens, maxAttempts: params.maxAttempts ?? DEFAULT_MAX_ATTEMPTS },
    // A number that was not named is settled by the rules in force when a draft gets its budget.
    ...(params.maxAttempts === null ? { attemptsNamed: false as const } : {}),
    callTimeoutSeconds: params.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS,
    ...(params.planningModel ? { planningModel: params.planningModel } : {}),
    ...(params.lighterWork ? { lighterWork: true as const } : {}),
    ...(params.strongerWork ? { strongerWork: true as const } : {}),
  };
  if (params.executor === MODEL_API) {
    // The owner names where the key is kept, and agrees to who pays: the key
    // at that reference, sent to the address the service calls.
    if (params.credential === null) {
      throw new VigivelaError('invalid_request', `Say where the key of the model API is kept: --credential <store>:<name>. The stores the service can read: ${CREDENTIAL_STORES.join(', ')}. ${KEY_FILE_HINT}`);
    }
    const endpoint = modelEndpoint(ctx.executors.env);
    if ('problem' in endpoint) throw new VigivelaError('executor_unavailable', `The model API cannot be chosen: ${endpoint.problem}`, { executor: params.executor });
    try {
      const reference = parseCredentialReference(params.credential);
      // The machine has no project whose key file could be meant.
      if (projectRoot === null && reference.store === 'file') {
        throw new VigivelaError('invalid_request', `${params.credential} is a key in one project's key file, and the machine's default belongs to no project. Keep the key on the machine (machine:<NAME>, in the machine's key file) or name another store: ${CREDENTIAL_STORES.filter((store) => store !== 'file').join(', ')}.`);
      }
      // Read now, and dropped at once: a reference nothing can be read from is not a choice.
      await ctx.executors.readCredential(params.credential, projectRoot ?? '');
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      throw new VigivelaError('executor_unavailable', `The model API cannot be chosen: ${error.message}`, { executor: params.executor, credential: params.credential });
    }
    const source = modelBillingSource(params.credential, endpoint);
    if (params.billing === null) {
      throw new VigivelaError('invalid_request', `Say who pays: the model API is paid for by ${source}. Choose it with that billing source to agree.`, { billingSource: source });
    }
    if (params.billing !== source) {
      throw new VigivelaError('executor_unavailable', `The model API is paid for by ${source}, not ${params.billing}: it is not the billing source you agreed to. Choose with the one shown.`, {
        agreed: params.billing,
        found: source,
      });
    }
    // The model is recorded by name, so that a later default does not change what was agreed to.
    return { executor: params.executor, settings: { model: params.model ?? MODEL_API_DEFAULT_MODEL, billingSource: source, credential: params.credential, ...limits } };
  }
  if (params.executor === CODEX_CLI) {
    if (params.credential !== null) throw new VigivelaError('invalid_request', 'Codex CLI brings its own managed login.');
    const host = connections.codex;
    if (!host || host.status !== 'ready' || host.billingSource === null) throw new VigivelaError('executor_unavailable', host?.detail ?? CODEX_LOGIN_PENDING, { executor: params.executor, status: host?.status ?? 'unavailable' });
    if (params.billing === null) throw new VigivelaError('invalid_request', 'Agree to the Codex subscription payer.', { billingSource: host.billingSource });
    if (params.billing !== host.billingSource) throw new VigivelaError('executor_unavailable', 'The Codex subscription payer differs from the one agreed to.', { agreed: params.billing, found: host.billingSource });
    return { executor: params.executor, settings: { model: params.model, billingSource: host.billingSource, ...limits } };
  }
  if (params.credential !== null) {
    throw new VigivelaError('invalid_request', 'Claude Code brings its own login: --credential belongs to the model API.');
  }
  const host = connections.claudeCode;
  if (host.status !== 'ready' || host.billingSource === null) {
    throw new VigivelaError('executor_unavailable', `Claude Code cannot be chosen: ${host.detail ?? `it is ${host.status}`}`, { executor: params.executor, status: host.status });
  }
  if (params.billing === null) {
    throw new VigivelaError('invalid_request', `Say who pays: Claude Code is paid for by ${host.billingSource}. Choose it with that billing source to agree.`, { billingSource: host.billingSource });
  }
  if (params.billing !== host.billingSource) {
    throw new VigivelaError(
      'executor_unavailable',
      `Claude Code is paid for by ${host.billingSource}, not ${params.billing}: it is not the billing source you agreed to. Look again (vigivela config) and choose with the one shown.`,
      { agreed: params.billing, found: host.billingSource },
    );
  }
  return { executor: params.executor, settings: { model: params.model, billingSource: host.billingSource, ...limits } };
}

// --- The machine's settings and its wall ---------------------------------------------

// Where the directories a wall is built from come from, and what they are.
export interface WallInputs {
  source: 'environment' | 'machine' | 'none';
  directories: string[];
}

// The directories the wall would be built from now: the service's environment
// where it sets VIGIVELA_WALL_READ (whatever it is, an empty list included),
// otherwise the machine's settings, otherwise none. The two lists are never merged.
export function wallInputsNow(db: Database, env: NodeJS.ProcessEnv): WallInputs {
  if (env.VIGIVELA_WALL_READ !== undefined) return { source: 'environment', directories: env.VIGIVELA_WALL_READ.split(delimiter).filter((entry) => entry !== '') };
  const listed = latestMachineSettings(db)?.wallRead;
  return listed ? { source: 'machine', directories: [...listed] } : { source: 'none', directories: [] };
}

// What the wall hears as VIGIVELA_WALL_READ.
export function wallReadValue(inputs: WallInputs, env: NodeJS.ProcessEnv): string | undefined {
  if (inputs.source === 'environment') return env.VIGIVELA_WALL_READ;
  return inputs.source === 'machine' ? inputs.directories.join(delimiter) : undefined;
}

// What the service needs to look for its wall again, and to say what it was built from.
export interface WallKeeper {
  // What the wall in force was built from.
  builtFrom(): WallInputs;
  // What the wall would be built from now: the one place that is worked out, for the look and for what is said of it.
  inputsNow(): WallInputs;
  // Detect the wall again with the inputs of now and put it in force for the calls that start afterwards. Throws a
  // claim_conflict, and changes nothing, while a process of any call runs.
  look(): Promise<void>;
}

export function wallStatus(ctx: ServiceContext): WallStatus {
  const built = ctx.wall.builtFrom();
  const now = ctx.wall.inputsNow();
  const { mode, detail } = ctx.health.containment;
  let remedy: string | null = null;
  if (mode === 'unavailable') {
    // The wall's own words: the cause in brackets, then what to install or do.
    const refused = withoutWallOff(ctx.engine.wallRefuses('Vigivela', []) ?? detail ?? 'No wall can be set up.');
    const after = refused.indexOf(').');
    remedy = (after >= 0 ? refused.slice(after + 2).trim() : refused) || refused;
    // Where the environment does not decide, the machine's settings are the other place to list a directory.
    if (built.source !== 'environment' && remedy.includes('VIGIVELA_WALL_READ')) {
      remedy = `${remedy} Or list the directory as a wall directory of the machine's settings, and ask the service to look for the wall again.`;
    }
  }
  return {
    containment: { mode, detail },
    remedy,
    readFrom: built.source,
    directories: built.directories,
    changedSince: built.directories.length !== now.directories.length || built.directories.some((dir, index) => dir !== now.directories[index]),
  };
}

// Whether the default executor in force was tried out: the row that set it names the try-out whose answer saved it.
function triedDefault(ctx: ServiceContext, row: { tryoutId: string | null }): TriedDefault | null {
  if (row.tryoutId === null) return null;
  const found = getTryout(ctx.db, row.tryoutId);
  if (found?.outcome !== 'answered' || found.endedAt === null) return null;
  return { tryoutId: found.tryoutId, at: found.endedAt, outcome: 'answered', durationMs: found.durationMs, totalTokens: found.totalTokens };
}

// What was placed, and who will tell the owner when it needs them. Read now and not kept with the answer: a request that is
// repeated later is told how it is then.
export function withTeller<T extends object>(ctx: ServiceContext, placed: T | Promise<T>): (T & { toldBy: string | null }) | Promise<T & { toldBy: string | null }> {
  const told = (answer: T): T & { toldBy: string | null } => {
    const name = latestMachineSettings(ctx.db)?.notify ?? null;
    return { ...answer, toldBy: name === null ? null : notifyProgram(name) };
  };
  return placed instanceof Promise ? placed.then(told) : told(placed);
}

export function machineSettingsView(ctx: ServiceContext): MachineSettingsView {
  const latest = latestMachineSettings(ctx.db);
  const executorSet = lastChangeOf(ctx.db, 'default_executor');
  const directoriesSet = lastChangeOf(ctx.db, 'wall_directories');
  const notifySet = lastChangeOf(ctx.db, 'notify_program');
  return {
    schemaVersion: SCHEMA_VERSION,
    defaultExecutor:
      latest?.executor != null && latest.settings != null
        ? {
            executor: latest.executor,
            model: latest.settings.model,
            billingSource: latest.settings.billingSource,
            credential: latest.settings.credential ?? null,
            budget: { ...latest.settings.budget, maxAttempts: attemptsOf(latest.settings, null) },
            attemptsNamed: latest.settings.attemptsNamed !== false,
            callTimeoutSeconds: latest.settings.callTimeoutSeconds,
            setBy: (executorSet ?? latest).changedBy,
            setAt: (executorSet ?? latest).changedAt,
            tried: triedDefault(ctx, executorSet ?? latest),
          }
        : null,
    notify: latest?.notify != null ? { program: notifyProgram(latest.notify), setBy: (notifySet ?? latest).changedBy, setAt: (notifySet ?? latest).changedAt, ordersWaiting: ordersWaiting(ctx).length } : null,
    wallDirectories: latest?.wallRead != null ? { directories: latest.wallRead, setBy: (directoriesSet ?? latest).changedBy, setAt: (directoriesSet ?? latest).changedAt } : null,
    dashboard: ctx.dashboard.view(),
    language: latest?.language ?? null,
    changedBy: latest?.changedBy ?? null,
    changedAt: latest?.changedAt ?? null,
    wall: wallStatus(ctx),
    projectsWithOtherChoice: projectsWithOtherChoice(ctx, latest?.executor != null && latest.settings != null ? { executor: latest.executor, settings: latest.settings } : null),
  };
}

// The projects whose own choice is not the machine's default: another executor, model, payer or key. A project keeps
// its choice when the default changes, so this is who keeps another one.
function projectsWithOtherChoice(ctx: ServiceContext, standard: { executor: string; settings: ChoiceSettings } | null): ProjectWithOtherChoice[] {
  const out: ProjectWithOtherChoice[] = [];
  for (const row of latestChoicesOfProjects(ctx.db)) {
    const own = row.settings;
    if (own === null) continue;
    const same =
      standard !== null &&
      row.executor === standard.executor &&
      own.billingSource === standard.settings.billingSource &&
      own.model === standard.settings.model &&
      (own.credential ?? null) === (standard.settings.credential ?? null);
    if (same) continue;
    out.push({ projectId: row.projectId as ProjectId, root: row.root, executor: row.executor, billingSource: own.billingSource, model: own.model, credential: own.credential ?? null });
  }
  return out;
}

export function handleMachineShow(ctx: ServiceContext): MachineSettingsView {
  return machineSettingsView(ctx);
}

async function findingsForRecord(ctx: ServiceContext): Promise<unknown> {
  try {
    return (await (await import('./doctor.ts')).handleDoctorShow(ctx, { cwd: '/' })).findings;
  } catch (error) {
    return { unavailable: error instanceof VigivelaError ? error.code : 'internal_error' };
  }
}

// A person changes the machine's settings. The default executor is checked the
// way `config executor` checks a project's choice; a part that is not given is
// kept as it was, and the new row carries it. Nothing here changes the wall in
// force or any project's choice. The act's entry keeps the findings `doctor`
// gives for the machine (outside a project, as `setup` asks for them) before
// anything changes: what `setup` showed before the choice, where nothing
// changed in between.
export async function handleMachineChange(ctx: ServiceContext, params: MachineChangeParams, act: Act | null = null): Promise<MachineSettingsView> {
  // Loaded here, not at the top: doctor.ts imports this module. The findings are a record of what was shown, never a
  // condition of the change: when doctor cannot give them, the entry says so and the change goes on.
  const { language } = params;
  // Of no use for the language, which rests on nothing of the machine and is one click on the page: the look asks each agent's program.
  const aboutMachine = params.defaultExecutor !== null || params.wallRead !== null || params.notify !== null || params.dashboard !== null;
  const doctorFindings = act && aboutMachine ? await findingsForRecord(ctx) : null;
  let chosen: { executor: string; settings: ChoiceSettings } | null | undefined;
  if (params.defaultExecutor !== null) {
    chosen = params.defaultExecutor.executor === 'none' ? null : await agreedChoice(ctx, params.defaultExecutor, null, await ctx.executors.connections(null));
  }
  const notify = params.notify === 'none' ? null : (params.notify ?? undefined);
  // A program that does not work is found out now, and not by waiting in vain.
  if (notify != null) await ctx.notices.tryOut(notify);
  // Nor does a port that is taken. Where the environment names the port, that one stays in force, and this is kept for later.
  if (params.dashboard !== null && ctx.dashboard.view().from !== 'environment') ctx.dashboard.tryOut(params.dashboard);
  transaction(ctx.db, () => {
    if (notify != null && latestMachineSettings(ctx.db)?.notify == null) ctx.notices.leaveOut(notify);
    const was = latestMachineSettings(ctx.db)?.settingId ?? null;
    writeMachineSettings(ctx, { chosen, wallRead: params.wallRead, notify, dashboard: params.dashboard, language, requester: params.requester, tryoutId: null });
    const written = latestMachineSettings(ctx.db);
    act?.record(ctx.db, { defaultExecutor: params.defaultExecutor, wallRead: params.wallRead, notify: params.notify, dashboard: params.dashboard, language, changed: written && written.settingId !== was ? written.changed : [], doctorFindings });
  });
  if (params.dashboard !== null) await ctx.dashboard.settle();
  return machineSettingsView(ctx);
}

// A new row of the machine's settings: the executor to keep as the default (undefined keeps it, null takes it
// away), the wall's directories (null keeps them), the program that tells the owner (as the executor) and the port of the
// page (null keeps it), and the language ("none" takes it away, null keeps it). A part that is not changed is carried over from the row in force. `tryoutId` names the try-out whose answer saved the default executor, when one did. Call inside a transaction.
export function writeMachineSettings(
  ctx: ServiceContext,
  change: { chosen: { executor: string; settings: ChoiceSettings } | null | undefined; wallRead: string[] | null; notify?: string | null | undefined; dashboard?: number | null; language?: string | null; requester: string | null; tryoutId: string | null },
): void {
  const was = latestMachineSettings(ctx.db);
  const changed: MachinePart[] = [];
  let executor = was?.executor ?? null;
  let settings = was?.settings ?? null;
  let wallRead = was?.wallRead ?? null;
  // "none" where there is no default is nothing to take away.
  if (change.chosen !== undefined && !(change.chosen === null && executor === null)) {
    executor = change.chosen?.executor ?? null;
    settings = change.chosen?.settings ?? null;
    changed.push('default_executor');
  }
  if (change.wallRead !== null) {
    wallRead = [...new Set(change.wallRead.map((dir) => resolve(dir)))];
    changed.push('wall_directories');
  }
  let notify = was?.notify ?? null;
  if (change.notify !== undefined && !(change.notify === null && notify === null)) {
    notify = change.notify;
    changed.push('notify_program');
  }
  let dashboard = was?.dashboard ?? null;
  if (change.dashboard != null && change.dashboard !== dashboard) {
    dashboard = change.dashboard;
    changed.push('dashboard_port');
  }
  let language = was?.language ?? null;
  if (change.language != null && (change.language === 'none' ? null : change.language) !== language) {
    language = change.language === 'none' ? null : change.language;
    changed.push('language');
  }
  if (changed.length === 0) return;
  insertMachineSettings(ctx.db, {
    settingId: newId('mst'),
    executor,
    settings,
    wallRead,
    notify,
    dashboard,
    language,
    changed,
    changedBy: `person:${change.requester ?? 'unknown'}`,
    changedAt: ctx.now(),
    tryoutId: changed.includes('default_executor') ? change.tryoutId : null,
  });
}

// A person asks the service to look for its wall again (a tool was installed, or the wall directories were changed).
// The act's entry is written before the look takes effect: the wall before it, and what the look builds it from.
// The wall as the entry of a look records it.
function wallOf(status: WallStatus): { mode: string; detail: string | null; readFrom: string; directories: string[] } {
  return { mode: status.containment.mode, detail: status.containment.detail, readFrom: status.readFrom, directories: status.directories };
}

export async function handleWallLook(ctx: ServiceContext, act: Act | null = null): Promise<WallLookResult> {
  const before = wallStatus(ctx);
  if (act) {
    const after = ctx.wall.inputsNow();
    transaction(ctx.db, () => act.record(ctx.db, { before: { mode: before.containment.mode, readFrom: before.readFrom, directories: before.directories }, after: { readFrom: after.source, directories: after.directories } }));
  }
  await ctx.wall.look();
  const now = wallStatus(ctx);
  // A look that found the wall changed is an entry of the service with both, naming the act of the person who asked.
  if (!sameWall(wallOf(before), wallOf(now))) ctx.journal.noted({ kind: 'service.wall', payload: { act: act?.entryId ?? null, before: wallOf(before), after: wallOf(now) } });
  return { schemaVersion: SCHEMA_VERSION, wall: now };
}

// The CLI wrote a key into the machine's key file, which goes through no socket: the act says so, with the reference and
// whether a key was replaced. Nothing else changes, and no value is ever sent.
export function handleMachineKey(ctx: ServiceContext, params: MachineKeyParams, act: Act | null = null): { schemaVersion: typeof SCHEMA_VERSION; reference: string; replaced: boolean } {
  if (act) transaction(ctx.db, () => act.record(ctx.db, { reference: params.reference, replaced: params.replaced }));
  return { schemaVersion: SCHEMA_VERSION, reference: params.reference, replaced: params.replaced };
}

// --- Canaries ---------------------------------------------------------------------------

// The project the person means: the one named (by ID or root), else the one
// that contains the directory they are in.
function canaryProject(db: Database, params: CanariesParams): ProjectRow {
  if (params.project === null) return requireProject(db, params);
  const named = params.project.startsWith('/') ? findProjectByRoot(db, canonicalDir(params.project)) : getProjectById(db, params.project);
  if (!named) throw new VigivelaError('project_not_registered', `No vigivela project is registered as ${params.project}.`, { project: params.project });
  return staying(db, named);
}

function canariesView(ctx: ServiceContext, project: ProjectRow): CanariesView {
  const standing = ctx.engine.acceptStandingOf(project.projectId);
  const accepted = latestPolicySet(ctx.db, project.projectId);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    cases: listCases(ctx.db, project.projectId),
    latestRun: latestRun(ctx.db, project.projectId) ?? null,
    accept: standing,
    holds: listHolds(ctx.db, project.projectId, 'accept').filter((h) => accepted !== undefined && h.heldAt >= accepted.acceptedAt),
  };
}

export function handleCanariesShow(ctx: ServiceContext, params: CanariesParams): CanariesView {
  return canariesView(ctx, canaryProject(ctx.db, params));
}

// Start a replay of the project's cases to the evaluator; returns the open run
// at once. `canaries.show` has it once it ended.
// The act's entry is written when the run starts, in the transaction that opens it, naming the run.
export async function handleCanariesRun(ctx: ServiceContext, params: CanariesParams, act: Act | null = null): Promise<CanaryRun> {
  const project = canaryProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  return ctx.engine.runCanaries(project.projectId, (runId) => act?.record(ctx.db, { runId }));
}

// Remove a case and its files (J27). Nothing else changes: a hold stays until a policy is accepted again.
// The act's entry keeps what the case held: its order, review and criteria, and the path, digest and size of each file.
export function handleCanariesRemove(ctx: ServiceContext, params: CanariesRemoveParams, act: Act | null = null): CanariesView {
  const project = canaryProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  ctx.engine.removeCanaryCase(project.projectId, params.caseId, (removed) =>
    act?.record(ctx.db, {
      caseId: removed.caseId,
      orderId: removed.orderId,
      revision: removed.revision,
      reviewId: removed.reviewId,
      source: removed.source,
      failing: removed.failing,
      files: removed.files.map((f) => ({ path: f.path, digest: f.digest, size: f.size })),
      createdAt: removed.createdAt,
    }),
    act?.entryId ?? null,
  );
  return canariesView(ctx, project);
}

// --- The journal ------------------------------------------------------------------------

// The entries of the journal, newest first: all of them, or those of a project (its ID or its root), of an order, or
// since a time. Reading changes nothing and needs no token.
export function handleJournalShow(ctx: ServiceContext, params: JournalParams): JournalView {
  let projectId: string | null = null;
  if (params.project !== null) projectId = canaryProject(ctx.db, { cwd: '/', project: params.project }).projectId;
  return { schemaVersion: SCHEMA_VERSION, entries: listEntries(ctx.db, { projectId, orderId: params.order, since: params.since }) };
}
