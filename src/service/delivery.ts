// Where the results of a project's orders go to a remote: what the requests are made with (`vigivela config delivery`),
// and sending a branch when the owner says so (`vigivela push`). How it is done is in src/engine/requests.ts.
import { SCHEMA_VERSION, type ConfigView, type DeliveryChoice, type HostingService, type PushResult, type RequestProgram } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import { placeWord } from '../core/words.ts';
import type { ConfigDeliveryParams, PushParams } from '../core/protocol.ts';
import { addressIn, takesToken } from '../engine/remote.ts';
import { transition } from '../engine/transitions.ts';
import { CredentialError, parseCredentialReference } from '../executor/credentials.ts';
import { transaction } from '../store/database.ts';
import { deliveryOf, insertDelivery, orderRequestOf, orderTreeOf, updateOrderRequest } from '../store/deliveries.ts';
import type { Act } from '../store/journal.ts';
import { placeInSeries } from '../store/series.ts';
import { getOrder, type OrderRow } from '../store/orders.ts';
import { configView, orderView, requireProject, statusOf, type ServiceContext } from './handlers.ts';

type RequestChoice = Extract<DeliveryChoice, { way: 'request' }>;

// The service each program makes requests at.
const MAKES_AT: Record<Exclude<RequestProgram, 'git'>, HostingService> = { gh: 'github', glab: 'gitlab' };

// What the requests of the project's orders are made with. A part that is null stays as it was. A token is tried before
// it is named: one that is refused is not saved.
export async function handleConfigDelivery(ctx: ServiceContext, params: ConfigDeliveryParams, act: Act | null = null): Promise<ConfigView> {
  const { db, engine } = ctx;
  const project = requireProject(db, params.cwd);
  if (act) act.projectId = project.projectId;
  const now = deliveryOf(db, project.projectId);
  if (now.way !== 'request') {
    throw new VigivelaError('invalid_request', 'The results of this project do not go to a remote, so there is nothing to send them with. To have each order become a request there: vigivela init --deliver request.');
  }
  const { remote } = now;
  const choice: RequestChoice = {
    ...now,
    with: params.with ?? now.with,
    credential: params.credential === null ? now.credential : params.credential === 'none' ? null : params.credential,
  };
  if (choice.with !== 'git' && MAKES_AT[choice.with] !== remote.service) {
    throw new VigivelaError('invalid_request', `${choice.with} makes requests at ${MAKES_AT[choice.with] === 'github' ? 'GitHub' : 'GitLab'}, and ${remote.name} is at ${placeWord(remote)}.`);
  }
  if (choice.with !== 'git' && (remote.web === null || remote.path === null)) throw new VigivelaError('invalid_request', `${remote.name} is a directory, and ${choice.with} makes requests at a service only.`);
  if (choice.credential !== null) {
    if (!takesToken(remote.web)) throw new VigivelaError('invalid_request', `A token is sent over https only, and ${remote.name} has no such address.`);
    try {
      parseCredentialReference(choice.credential);
      await ctx.executors.readCredential(choice.credential, project.root);
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      throw new VigivelaError('invalid_request', `Nothing was changed: ${error.message}`, { credential: choice.credential });
    }
  }
  const { kind, program, ...trial } = await engine.requests.trial(project.root, choice);
  if (choice.credential !== null && choice.credential !== now.credential && kind === 'login') {
    throw new VigivelaError('invalid_request', `Nothing was changed: ${placeWord(remote)} did not take the token kept at ${choice.credential} (${trial.problem ?? ''}). It needs to read and write the content of ${remote.path}${remote.service === 'github' ? ' (contents: write)' : remote.service === 'gitlab' ? ' (write_repository)' : ''}.`, { credential: choice.credential });
  }
  if (program !== null && choice.with !== now.with) throw new VigivelaError('invalid_request', `Nothing was changed: ${program}.`, { with: choice.with });
  transaction(db, () => {
    const changed = JSON.stringify(choice) !== JSON.stringify(deliveryOf(db, project.projectId));
    act?.record(db, { with: params.with, credential: params.credential, delivery: choice, changed });
    if (changed) insertDelivery(db, { deliveryId: newId('dlv'), projectId: project.projectId, actId: act?.entryId ?? null, choice, chosenAt: ctx.now() });
  });
  engine.requests.reopen(project.projectId);
  return { ...configView(ctx, project, await ctx.executors.connections(project.projectId)), remoteTrial: trial };
}

// Send the branch of an order now. The service tries it by itself. Where the login needs the owner, the answer holds the
// push for their own terminal, and the client says afterwards that it went through (`pushed`).
export async function handlePush(ctx: ServiceContext, params: PushParams, act: Act | null = null): Promise<PushResult> {
  const { db, engine } = ctx;
  if (act) act.orderId = params.orderId;
  const project = requireProject(db, params.cwd);
  if (act) act.projectId = project.projectId;
  const order = (): OrderRow => {
    const row = getOrder(db, project.projectId, params.orderId);
    if (!row) throw new VigivelaError('order_not_found', `No order ${params.orderId} in this project.`, { projectId: project.projectId });
    return row;
  };
  const row = order();
  const request = orderRequestOf(db, row.orderId);
  const commit = orderTreeOf(db, row.orderId)?.delivered ?? null;
  const about = { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion };
  if (!request) throw new VigivelaError('decision_not_pending', `The branch of order ${row.orderId} stays on this machine: there is no remote to send it to.`, about);
  if (row.state !== 'waiting_for_person' || row.pendingDecision?.kind !== 'take_in' || commit === null || engine.beingTakenIn(row.orderId)) {
    throw new VigivelaError('decision_not_pending', `Order ${row.orderId} is ${row.state} and has no accepted result to send now.`, about);
  }
  if (params.anyway) {
    if (request.problem !== 'secret') throw new VigivelaError('decision_not_pending', `Nothing that looks like a secret holds order ${row.orderId} back.`, about);
    // The word is about what was shown.
    if (params.at !== row.stateVersion) {
      throw new VigivelaError('stale_state', `Order ${row.orderId} has moved on: you decided on state version ${params.at ?? 'none'}, it is now ${row.stateVersion}. Look at it again.`, { latest: statusOf(ctx, row) });
    }
  }
  // Held back before it joined its series: what the owner cleared joins now, and is sent with the others.
  const joins = params.anyway && placeInSeries(db, row.orderId)?.joinedAt === null;
  transaction(db, () => {
    act?.record(db, { commit, anyway: params.anyway, byOwnGit: params.pushed !== null });
    if (params.anyway) updateOrderRequest(db, row.orderId, { cleared: commit, problem: null, problemDetail: null });
    if (joins) {
      transition(db, { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['waiting_for_person'], to: 'running', kind: 'secret_cleared', actor: `person:${params.requester ?? 'unknown'}`, payload: { commit }, step: 'deliver' }, ctx.now());
    }
  });
  if (params.pushed) {
    if (params.pushed.commit === commit) await engine.requests.pushedByOwner(row, commit, addressIn(params.pushed.said));
  } else if (joins) engine.kick(row.orderId);
  else if (params.anyway || request.problem !== 'secret') await engine.requests.send(row);
  engine.requestNews(row.orderId);
  const after = order();
  const now = orderRequestOf(db, row.orderId);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    ...orderView(ctx, after),
    orderId: row.orderId as PushResult['orderId'],
    sent: now?.sent === commit && now.problem === null,
    request: now ? { remote: now.remote, address: now.address, opens: now.opens } : null,
    terminal: now?.problem === 'login' ? engine.requests.terminalPush(after) : null,
    ...(joins ? { joins } : {}),
  };
}
