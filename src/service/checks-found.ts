// `vigivela checks find`: the commands of a project that look like its checks, and the trying of them once its owner said
// yes to the list. Finding only reads. Trying is a person's act and runs behind the wall; end-to-end tests are tried outside
// it where that person said so of each of them. What passed is written to the
// checks file and accepted as every checks file is: by the owner's own command line, or here where the page asked for it.
import { SCHEMA_VERSION, type ChecksFound, type ChecksTried, type FoundCheck, type ReportView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { ChecksTriedParams, ChecksTryParams, ListParams, StatusParams } from '../core/protocol.ts';
import { digestOf } from '../core/workspace.ts';
import { filesAt, filesHere } from '../engine/finding.ts';
import type { OrdersStart } from '../engine/ordertree.ts';
import { mainThere } from '../engine/remote.ts';
import { commitOf, lookAtRepository, mainLineCommit } from '../engine/repository.ts';
import { CHECKS_FILE } from '../project/checks-file.ts';
import { findChecks } from '../project/find-checks.ts';
import { stillToOffer, waitsForRepair } from '../project/found-checks.ts';
import type { Database } from '../store/database.ts';
import { latestCheckSet } from '../store/checks.ts';
import { deliveryOf } from '../store/deliveries.ts';
import type { Act, JournalKeeper } from '../store/journal.ts';
import type { ProjectRow } from '../store/projects.ts';
import { saveTried } from './adding.ts';
import { checksView, handleReport, requireProject, type ServiceContext } from './handlers.ts';

type Reads = Pick<ServiceContext, 'db' | 'engine'>;

const nothing = (why: string): VigivelaError => new VigivelaError('invalid_request', `The checks of this project cannot be looked for: ${why}`);

// The commit an order placed now would start from. `fetched`: the remote is asked first, as for an order.
async function startOf({ db, engine }: Reads, project: ProjectRow, fetched: boolean): Promise<OrdersStart | null> {
  const delivery = deliveryOf(db, project.projectId);
  if (delivery.way === 'directory') return null;
  const { mainLine } = delivery;
  const look = await lookAtRepository(project.root, mainLine);
  if (!look.ok) throw nothing(look.reason);
  let commit: string | null = null;
  if (delivery.way === 'request') {
    if (fetched) {
      ({ commit } = await engine.requests.start(project.root, delivery).catch((error: unknown) => {
        const reason = error instanceof VigivelaError ? error.details?.reason : undefined;
        throw typeof reason === 'string' ? nothing(reason) : error;
      }));
    } else commit = await commitOf(project.root, mainThere(delivery.remote, mainLine));
  }
  return { ...look.repository, commit: commit ?? (await mainLineCommit(project.root, mainLine)) };
}

async function look(ctx: Reads, project: ProjectRow, fetched: boolean): Promise<{ view: ChecksFound; start: OrdersStart | null }> {
  const start = await startOf(ctx, project, fetched);
  const accepted = latestCheckSet(ctx.db, project.projectId)?.checks ?? [];
  const files = start === null ? filesHere(project.root) : filesAt(project.root, start.prefix, start.commit);
  const all = await findChecks(files, accepted.map((check) => check.name));
  const { found, registered } = stillToOffer(all.found, accepted);
  return { start, view: { schemaVersion: SCHEMA_VERSION, projectId: project.projectId, commit: start?.commit ?? null, found, leftOut: all.leftOut, registered, digest: digestOf(JSON.stringify(found)) } };
}

// Whether there is something to find in a project that has no accepted check, for what only says so (`doctor`, a report).
export async function somethingToFind(ctx: Reads, project: ProjectRow): Promise<boolean> {
  if ((latestCheckSet(ctx.db, project.projectId)?.checks.length ?? 0) > 0) return false;
  try {
    return (await look(ctx, project, false)).view.found.length > 0;
  } catch {
    return false;
  }
}

// The report of an order; that of a result that was taken in says too where there are checks to find.
export async function handleReportShow(ctx: ServiceContext, params: StatusParams): Promise<ReportView> {
  const view = handleReport(ctx, params);
  return { ...view, ...(await toFindAfter(ctx, requireProject(ctx.db, params), view)) };
}

async function toFindAfter(ctx: Reads, project: ProjectRow, { report }: ReportView): Promise<Pick<ReportView, 'checksToFind'>> {
  if (report?.outcome !== 'succeeded') return {};
  const named = new Set(report.finalReview?.criteria.map((c) => c.evidence?.args.check));
  const checks = (latestCheckSet(ctx.db, project.projectId)?.checks ?? []).filter((check) => named.has(check.name) && waitsForRepair(check)).map((check) => check.name);
  if (checks.length > 0) return { checksToFind: { why: 'repaired', checks } };
  return (await somethingToFind(ctx, project)) ? { checksToFind: { why: 'none_accepted' } } : {};
}

// A file nobody accepted would be accepted along with what is found now.
function refuseUnaccepted(db: Database, project: ProjectRow): void {
  const { accepted, file, upToDate } = checksView(db, project);
  if (upToDate) return;
  const why =
    file.status === 'missing'
      ? `${CHECKS_FILE} is gone, and its checks are still accepted. Put the file back`
      : file.status === 'invalid'
        ? `${CHECKS_FILE} cannot be read (${file.reason}). Correct or remove it`
        : `${CHECKS_FILE} ${accepted === null ? 'was never accepted' : 'is not the one that was accepted'}. Look at it (vigivela checks), then accept it (vigivela checks accept) or remove it`;
  throw new VigivelaError('checks_changed', `${why}, and look for more checks afterwards.`, { path: CHECKS_FILE });
}

export async function handleChecksFind(ctx: ServiceContext, params: ListParams): Promise<ChecksFound> {
  const project = requireProject(ctx.db, params);
  refuseUnaccepted(ctx.db, project);
  return (await look(ctx, project, false)).view;
}

export async function handleChecksTry(ctx: ServiceContext, params: ChecksTryParams, act: Act | null = null, keeper: JournalKeeper | null = null): Promise<ChecksTried> {
  const project = requireProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  refuseUnaccepted(ctx.db, project);
  const { view, start } = await look(ctx, project, true);
  if (view.digest !== params.digest) {
    throw new VigivelaError('checks_changed', 'Nothing was run: the commands found are not the ones you were shown any more. Look at the list again: vigivela checks find.', { reviewed: params.digest, found: view.digest });
  }
  const commands = params.outside === null ? view.found : outsideOnly(view.found, params.outside);
  if (commands.length === 0) throw new VigivelaError('invalid_request', 'Nothing was run: there is nothing to try.');
  const { source, directories } = ctx.wall.builtFrom();
  // The saving is an act of its own, of the same person: it comes minutes later, and may be refused.
  const save = (tried: ChecksTried): string[] => {
    const saving = act && keeper ? keeper.open('checks.accept', act.caller) : null;
    if (act && saving) Object.assign(saving, { admitted: act.admitted, via: act.via, requester: act.requester });
    try {
      return saveTried(ctx, project, tried, saving);
    } catch (error) {
      if (saving) keeper?.refused(saving, error);
      throw error;
    }
  };
  return ctx.engine.tryChecks(
    project.projectId,
    commands,
    start,
    { shown: directories, bySetup: source !== 'environment' },
    (tryId) => act?.record(ctx.db, { tryId, commit: view.commit, commands: commands.map(({ name, run, outside }) => ({ name, run, ...(outside ? { outside } : {}) })) }),
    params.save ? save : undefined,
  );
}

// Those the owner lets run outside the wall: end-to-end tests of the list they were shown, and nothing else.
function outsideOnly(found: readonly FoundCheck[], names: readonly string[]): FoundCheck[] {
  const some = found.filter((command) => names.includes(command.name));
  const other = names.find((name) => !some.some((command) => command.name === name && command.kind === 'e2e'));
  if (other !== undefined) throw new VigivelaError('invalid_request', `Nothing was run: only end-to-end tests that were found can be tried outside the wall, and ${other} is none.`);
  return some.map((command) => ({ ...command, outside: true }));
}

export function handleChecksTried(ctx: ServiceContext, params: ChecksTriedParams): ChecksTried {
  return ctx.engine.triedChecks(requireProject(ctx.db, params).projectId, params.tryId);
}

export async function handleChecksStopTrying(ctx: ServiceContext, params: ChecksTriedParams, act: Act | null = null): Promise<ChecksTried> {
  const project = requireProject(ctx.db, params);
  if (act) act.projectId = project.projectId;
  act?.record(ctx.db, { tryId: params.tryId });
  return ctx.engine.stopTrying(project.projectId, params.tryId);
}
