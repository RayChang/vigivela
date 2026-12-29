// The branch of an order at the project's remote: where an order starts from
// there, sending the accepted result, the request made of it, and noticing what
// became of it. What git says to the remote is in remote.ts, the text of a
// request in request-text.ts, and what is on record in store/deliveries.ts.
//
// Every step can be repeated. What is found here is only written down; the
// engine then moves the order on (Engine.requestNews).
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { DeliveryChoice, HostingService, ProjectRemote, RemoteTrial, RequestProgram } from '../core/contracts.ts';
import type { Waits } from '../core/causes.ts';
import { VigivelaError } from '../core/errors.ts';
import { placeWord, requestLabel, requestWord } from '../core/words.ts';
import { CredentialError, type CredentialReader } from '../executor/credentials.ts';
import { machinePlace, parseKeyFile, projectPlace, readKeyText, type KeyPlace } from '../project/secrets.ts';
import type { Database } from '../store/database.ts';
import { deliveryOf, orderRequestOf, orderTreeOf, recordClosedThere, recordDelivered, updateOrderRequest, type OrderRequestRow, type OrderTreeRow } from '../store/deliveries.ts';
import { getRevision } from '../store/engine.ts';
import type { OrderRow } from '../store/orders.ts';
import { getProjectById } from '../store/projects.ts';
import { recentFaults } from './numbers.ts';
import { branchOf, type OrderTrees } from './ordertree.ts';
import { closeRequest, findRequest, MAKES_AT, openRequest, type Program } from './programs.ts';
import { PIPELINES } from './registered.ts';
import { asksAPerson, branchThere, fetchBranch, fetchMain, lookAtRemote, mainThere, mergedInto, pushArguments, pushBranch, readByAnybody, tryPush, type MergeSeen, type Reach, type RemoteProblem } from './remote.ts';
import { clashBetween, commitOf, contentOf, git, gitOrThrow, isAncestor } from './repository.ts';
import { reportDraft } from './report.ts';
import { heldBy, seriesOf } from './series.ts';
import { asMarkdown, githubForm, gitlabOptions, opensRequest, requestText, seriesText, type RequestText } from './request-text.ts';
import { envValues, foundWords, searchPatch, searchText, type Found, type KnownValue } from './secret-search.ts';

type RequestChoice = Extract<DeliveryChoice, { way: 'request' }>;

// How long after each failure the next try is made; the last one goes on.
const TRY_AGAIN_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
// Placing an order waits for the remote no longer than this.
const START_TIMEOUT_MS = 20_000;
// The owner sits before a trial, and a remote that answers takes a few seconds.
const TRIAL_TIMEOUT_MS = 30_000;
// Whoever cancels an order waits for its request to be closed no longer than this.
const CLOSE_TIMEOUT_MS = 20_000;
const MAX_ENV_BYTES = 256 * 1024;

// An order whose request was merged: how that was seen, the branch as it was then, and how many of its commits are somebody else's.
export interface Merged extends Omit<MergeSeen, 'how'> {
  // `told`: the service said so, and the content does not show it.
  how: MergeSeen['how'] | 'told';
  there: string;
  added: number;
}

// What became of a request, and the accepted commit it was looked at for: said of another result, it says nothing.
export interface RequestNews {
  of: string;
  became: Merged | 'closed';
}

// The remote the results of a project are to go to, from its repository and what the owner said of it. `former` is what
// was chosen before: for the same remote the token stays, and the program unless `with` names another.
export async function requestChoice(root: string, mainLine: string, asked: { remote: string | null; service: HostingService | null; with?: RequestProgram | null }, former: DeliveryChoice): Promise<RequestChoice> {
  const no = (reason: string): VigivelaError => new VigivelaError('invalid_request', `Nothing was saved: orders of this project cannot become requests at a remote. ${reason}`, { reason });
  const look = await lookAtRemote(root, mainLine, asked.remote);
  if (!look.ok) throw no(look.reason);
  const { name, host, path, web } = look.remote;
  const service = asked.service ?? look.remote.service ?? (host === null ? 'other' : null);
  if (service === null) throw no(`Vigivela cannot tell which service ${host} is. Say it: --service github, --service gitlab, or --service other.`);
  const remote: ProjectRemote = { name, host, path, web, service };
  const same = former.way === 'request' && JSON.stringify(former.remote) === JSON.stringify(remote);
  const program = asked.with ?? (same ? former.with : 'git');
  if (asked.with != null && asked.with !== 'git') {
    if (MAKES_AT[asked.with] !== service) throw no(`${asked.with} makes requests at ${MAKES_AT[asked.with] === 'github' ? 'GitHub' : 'GitLab'}, and ${name} is at ${placeWord(remote)}. Leave --with out, or name the program of that service.`);
    if (web === null || path === null) throw no(`${name} is a directory, and ${asked.with} makes requests at a service only.`);
  }
  return { way: 'request', mainLine, remote, with: program, credential: same ? former.credential : null };
}

export interface Trial extends RemoteTrial {
  kind: RemoteProblem['kind'] | null;
  // Why the program the owner named does not work there.
  program: string | null;
}

export interface RequestsOptions {
  db: Database;
  trees: OrderTrees;
  stateDir: string;
  // Reads a token by where the owner said it is kept.
  readCredential: CredentialReader;
  now: () => string;
  log: (message: string) => void;
  // Whether the project of an order is being removed: then nothing more is sent, and nothing looked at.
  left: (orderId: string) => boolean;
  // Shorter times between tries, for a drill.
  tryAgainMs?: number | undefined;
}

export class Requests {
  private readonly o: RequestsOptions;
  private readonly db: Database;
  private readonly stopping = new AbortController();
  // What is under way for each order: one thing at a time.
  private readonly turns = new Map<string, Promise<unknown>>();
  // The projects whose remote the service does not look at by itself: the login was refused, or asks a person each time.
  // What the owner's own git brings here is looked at.
  private readonly closed = new Set<string>();
  // The clash of two commits, as it was last worked out for an order.
  private readonly clashes = new Map<string, { pair: string; files: string[] }>();

  constructor(options: RequestsOptions) {
    this.o = options;
    this.db = options.db;
  }

  // git is stopped with the service, and what it was doing is done again after the next start.
  async stop(): Promise<void> {
    this.stopping.abort();
    await Promise.allSettled([...this.turns.values()]);
  }

  // Ends once nothing is under way for these orders.
  async settled(orderIds: readonly string[]): Promise<void> {
    await Promise.allSettled(orderIds.map((id) => this.turns.get(id)));
  }

  private inTurn<T>(orderId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(orderId) ?? Promise.resolve()).then(work, work);
    this.turns.set(orderId, turn);
    const over = (): void => {
      if (this.turns.get(orderId) === turn) this.turns.delete(orderId);
    };
    turn.then(over, over);
    return turn;
  }

  private rootOf(projectId: string): string {
    const root = getProjectById(this.db, projectId)?.root;
    if (!root) throw new Error(`Project ${projectId} does not exist.`);
    return root;
  }

  // --- The remote ------------------------------------------------------------------

  // How the project's remote is reached: with its own token where the owner named one, else with the login of their git.
  async reach(root: string, choice: Pick<RequestChoice, 'remote' | 'credential'>): Promise<Reach> {
    const { remote, credential } = choice;
    const token = credential === null ? null : { value: await this.o.readCredential(credential, root), service: remote.service };
    return { remote, token, signal: this.stopping.signal };
  }

  // As `reach`, for an order: the remote is the one it began with, the token the one the project has now.
  private async reachOf(root: string, projectId: string, remote: ProjectRemote): Promise<Reach | RemoteProblem> {
    try {
      return await this.reach(root, { remote, credential: this.withNow(projectId, remote).credential });
    } catch (error) {
      if (error instanceof CredentialError) return { kind: 'login', detail: error.message };
      throw error;
    }
  }

  // What the project's requests are made with now; for an order at another remote than the project's, plain git.
  private withNow(projectId: string, remote: ProjectRemote): Pick<RequestChoice, 'with' | 'credential'> {
    const now = deliveryOf(this.db, projectId);
    return now.way === 'request' && now.remote.web === remote.web && now.remote.path === remote.path ? now : { with: 'git', credential: null };
  }

  // The program the owner named, ready to be asked about this remote; null with plain git.
  private async programOf(root: string, remote: ProjectRemote, choice: Pick<RequestChoice, 'with' | 'credential'>): Promise<Program | { problem: string } | null> {
    if (choice.with === 'git') return null;
    try {
      const token = choice.credential === null ? null : await this.o.readCredential(choice.credential, root);
      return { name: choice.with, root, remote, token, signal: this.stopping.signal };
    } catch (error) {
      if (error instanceof CredentialError) return { problem: error.message };
      throw error;
    }
  }

  // The commit an order placed now starts from: the main line there, fetched first. Where that does not work it is the one last fetched, and why.
  async start(root: string, choice: RequestChoice): Promise<{ commit: string; notFetched: string | null }> {
    let problem: RemoteProblem | null;
    try {
      problem = await fetchMain(root, { ...(await this.reach(root, choice)), timeoutMs: START_TIMEOUT_MS }, choice.mainLine);
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      problem = { kind: 'login', detail: error.message };
    }
    const commit = await commitOf(root, mainThere(choice.remote, choice.mainLine));
    if (commit === null) {
      const reason = `${choice.mainLine} at ${choice.remote.name} could not be fetched: ${(problem?.detail ?? 'there is no such branch').replace(/[.\s]*$/, '')}.`;
      throw new VigivelaError('invalid_request', `The order was not saved: ${reason} Fetch it yourself (git fetch ${choice.remote.name}) and submit it again.`, { reason });
    }
    return { commit, notFetched: problem?.detail ?? null };
  }

  // The same for an order that begins later than it was placed: at the remote it goes to, with what the project's requests are made with now.
  startAt(root: string, projectId: string, remote: ProjectRemote, mainLine: string): Promise<{ commit: string; notFetched: string | null }> {
    return this.start(root, { way: 'request', remote, mainLine, ...this.withNow(projectId, remote) });
  }

  // Whether the main line can be fetched and a branch would be let in, found out without sending anything.
  async trial(root: string, choice: RequestChoice): Promise<Trial> {
    const [tried, open] = await Promise.all([this.tryRemote(root, choice), readByAnybody(choice.remote, TRIAL_TIMEOUT_MS, this.stopping.signal)]);
    return { ...tried, public: open };
  }

  private async tryRemote(root: string, choice: RequestChoice): Promise<Trial> {
    const { remote, mainLine, credential } = choice;
    const top = (await gitOrThrow(root, ['rev-parse', '--show-toplevel'])).trim();
    const pipelines = PIPELINES.map((path): string => (path === '.github' ? '.github/workflows' : path)).filter((path) => existsSync(join(top, path)));
    const asks = credential === null && (await this.asks(root, remote, null));
    const said = (problem: RemoteProblem | null, program: string | null = null): Trial => ({ problem: problem?.detail ?? program, kind: problem?.kind ?? null, asksAPerson: asks, pipelines, program });
    let reach: Reach;
    try {
      reach = { ...(await this.reach(root, choice)), timeoutMs: TRIAL_TIMEOUT_MS };
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      return said({ kind: 'login', detail: error.message });
    }
    const fetched = await fetchMain(root, reach, mainLine);
    if (fetched !== null) return said(fetched);
    const commit = await commitOf(root, mainThere(remote, mainLine));
    const refused: RemoteProblem | null = commit === null ? { kind: 'refused', detail: `${remote.name} has no branch ${mainLine}` } : await tryPush(root, reach, commit, branchOf('trial'));
    const program = await this.programOf(root, remote, choice);
    const asked = program === null || 'problem' in program ? program : await findRequest(program, branchOf('trial'));
    return said(refused, asked !== null && 'problem' in asked ? asked.problem : null);
  }

  // Whether the login puts a question before a person each time it is used.
  async asks(root: string, remote: Pick<ProjectRemote, 'name'>, projectId: string | null): Promise<boolean> {
    return !(projectId !== null && this.hasToken(projectId)) && (await asksAPerson((await git(root, ['remote', 'get-url', '--push', '--', remote.name])).stdout.trim()));
  }

  hasToken(projectId: string): boolean {
    const now = deliveryOf(this.db, projectId);
    return now.way === 'request' && now.credential !== null;
  }

  // Whether a merge is noticed without the owner: by git, or by the program they named, which has a login of its own.
  looksByItself(projectId: string): boolean {
    const now = deliveryOf(this.db, projectId);
    return !this.closed.has(projectId) || (now.way === 'request' && now.with !== 'git');
  }

  // The owner changed how the remote is reached: it is tried again.
  reopen(projectId: string): void {
    this.closed.delete(projectId);
  }

  // --- Secrets ---------------------------------------------------------------------

  // The values this machine keeps as secrets: the key files, and the `.env` files of the project. One that the main line holds already is none.
  private async known(root: string, base: string): Promise<KnownValue[]> {
    const values: KnownValue[] = [];
    const keysOf = (place: KeyPlace): void => {
      try {
        for (const [name, value] of parseKeyFile(readKeyText(place), place.label)) if (value.length >= 12) values.push({ value, called: `the value of ${name} in ${place.label}` });
      } catch {
        // No such file, or one the service does not read keys from either.
      }
    };
    keysOf(projectPlace(root));
    keysOf(machinePlace(this.o.stateDir));
    const listed = await git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ':(glob)**/.env*', ':(exclude,glob)**/node_modules/**']);
    for (const path of listed.stdout.split('\0').filter((p) => p !== '' && !/example|sample|template/i.test(basename(p)))) {
      try {
        if ((await stat(join(root, path))).size <= MAX_ENV_BYTES) values.push(...envValues(await readFile(join(root, path), 'utf8'), path));
      } catch {
        // Gone, or not to be read.
      }
    }
    if (values.length === 0) return [];
    const there = await git(root, ['grep', '--no-color', '-h', '-o', '-a', '-F', '-f', '-', base], { input: `${values.map((v) => v.value).join('\n')}\n` });
    const open = new Set(there.stdout.split('\n'));
    return values.filter((v) => !open.has(v.value));
  }

  // Looks at the change of an order before it is committed. The owner's word that it holds no secret is for the very
  // content they saw: what differs from it is searched like any other.
  async inspector(order: OrderRow): Promise<(patch: string) => Promise<Found[]>> {
    const tree = this.treeOf(order.orderId);
    const known = await this.known(this.rootOf(order.projectId), tree.base);
    const cleared = orderRequestOf(this.db, order.orderId)?.cleared ?? null;
    return async (patch) => {
      const found = searchPatch(patch, known);
      if (found.length === 0 || cleared === null) return found;
      const [now, then] = await Promise.all([gitOrThrow(tree.tree, ['write-tree']), contentOf(tree.tree, cleared)]);
      return now.trim() === then ? [] : found;
    };
  }

  // --- Sending ---------------------------------------------------------------------

  private treeOf(orderId: string): OrderTreeRow {
    const tree = orderTreeOf(this.db, orderId);
    if (!tree) throw new Error(`Order ${orderId} has no branch.`);
    return tree;
  }

  private textOf(order: OrderRow): RequestText {
    return textOf(this.db, order, this.o.now());
  }

  // Where what an order offers starts: where the order did, or, in a series, the first one it holds that is not in the main line.
  private startOf(order: OrderRow): string {
    return this.treeOf(heldBy(this.db, order)[0]?.orderId ?? order.orderId).base;
  }

  // What the server is asked to do with the branch; nothing where a program makes the request afterwards.
  private optionsFor(projectId: string, remote: ProjectRemote, mainLine: string, text: RequestText): string[] {
    return remote.service === 'gitlab' && this.withNow(projectId, remote).with === 'git' ? gitlabOptions(mainLine, text) : [];
  }

  // Send the commit offered to the owner, and have the request made or its page named. What came of it is written down.
  send(order: OrderRow): Promise<void> {
    return this.inTurn(order.orderId, async () => {
      if (this.o.left(order.orderId)) throw new VigivelaError('project_not_registered', 'Nothing was sent: the project is being removed.');
      const row = orderRequestOf(this.db, order.orderId);
      let tip = this.treeOf(order.orderId).delivered;
      const { goesTo: branch, mainLine } = this.treeOf(order.orderId);
      const base = this.startOf(order);
      if (!row || tip === null || tip === base || (row.sent === tip && row.problem === null && !row.gone)) return;
      const root = this.rootOf(order.projectId);
      const text = this.textOf(order);
      if (row.cleared !== tip) {
        const found = searchText(`${text.title}\n${asMarkdown(text)}`, await this.known(root, base));
        if (found.length > 0) return this.failed(row, { kind: 'secret', detail: foundWords(found) });
      }
      if (row.mainBefore === null) updateOrderRequest(this.db, order.orderId, { mainBefore: await commitOf(root, mainThere(row.remote, mainLine)) });
      const reach = await this.reachOf(root, order.projectId, row.remote);
      if ('kind' in reach) return this.failed(row, reach);
      const options = this.optionsFor(order.projectId, row.remote, mainLine, text);
      let pushed = await pushBranch(root, reach, { commit: tip, branch }, options);
      if ('kind' in pushed && pushed.kind === 'moved') {
        // Somebody added to the branch there: theirs comes in first, and nothing is written over.
        const there = await fetchBranch(root, reach, branch);
        const joined = 'kind' in there ? there : await this.o.trees.join(order, there.commit, `what was added at ${row.remote.name}`);
        if ('commit' in joined) {
          tip = joined.commit;
          recordDelivered(this.db, order.orderId, tip, this.treeOf(order.orderId).ignored);
          pushed = await pushBranch(root, reach, { commit: tip, branch }, options);
        } else if (joined.kind === 'conflict') pushed = { kind: 'moved', detail: `somebody changed the same place there, in ${joined.files.join(', ')}` };
        else pushed = { kind: joined.kind, detail: joined.detail };
      }
      const asks = await this.asks(root, row.remote, order.projectId);
      // A window that nobody answered: it is not put up again and again.
      if ('kind' in pushed) return this.failed(row, asks && pushed.kind === 'unreachable' && /did not end/.test(pushed.detail) ? { ...pushed, kind: 'login' } : pushed);
      if (asks) this.closed.add(order.projectId);
      else this.closed.delete(order.projectId);
      await this.sent(order, tip, pushed.address, text);
    });
  }

  private failed(row: OrderRequestRow, failure: RemoteProblem | { kind: 'secret'; detail: string }): void {
    // Stopped with the service: it is sent after the next start.
    const stopped = this.stopping.signal.aborted;
    const problem = stopped ? { kind: 'unreachable' as const, detail: 'the service was stopped meanwhile' } : failure;
    const tries = row.problem === 'unreachable' ? row.problemTries + 1 : 1;
    const wait = stopped ? 0 : this.o.tryAgainMs ?? TRY_AGAIN_MS[Math.min(tries, TRY_AGAIN_MS.length) - 1] ?? 0;
    updateOrderRequest(this.db, row.orderId, {
      problem: problem.kind,
      problemDetail: problem.detail,
      problemTries: tries,
      nextTry: problem.kind === 'unreachable' ? new Date(Date.parse(this.o.now()) + wait).toISOString() : null,
    });
    this.o.log(`order ${row.orderId}: its branch was not sent to ${row.remote.name} (${problem.kind}): ${problem.detail}`);
  }

  // The branch is there. `named` is the address the server gave in its answer.
  private async sent(order: OrderRow, tip: string, named: string | null, text: RequestText): Promise<void> {
    const row = orderRequestOf(this.db, order.orderId);
    if (!row) return;
    const { goesTo: branch, mainLine } = this.treeOf(order.orderId);
    const { remote } = row;
    const made = await this.opened(order, row, text);
    let address = made?.address ?? (named === null ? null : { address: named, opens: opensRequest(named) ? ('request' as const) : ('form' as const) });
    if (address?.opens !== 'request') {
      // The request known from before is still the one; else GitHub's page is given with everything filled in.
      if (row.opens === 'request' && row.address !== null) address = { address: row.address, opens: 'request' };
      else if (remote.service === 'github' && remote.web !== null && remote.path !== null) address = { address: githubForm(remote.web, remote.path, mainLine, branch, text), opens: 'form' };
    }
    updateOrderRequest(this.db, order.orderId, {
      sent: tip,
      there: tip,
      added: await this.addedBySomebody(order, tip, await commitOf(this.rootOf(order.projectId), mainThere(remote, mainLine))),
      ...(address ?? {}),
      notOpened: made?.problem ?? null,
      problem: null,
      problemDetail: null,
      problemTries: 0,
      nextTry: null,
      clash: [],
      gone: false,
    });
    if (made?.address) recordClosedThere(this.db, order.orderId, false);
  }

  // The request, made or renewed by the program the owner named. Null with plain git.
  private async opened(order: OrderRow, row: OrderRequestRow, text: RequestText): Promise<{ address: { address: string; opens: 'request' } | null; problem: string | null } | null> {
    const { goesTo: branch, mainLine } = this.treeOf(order.orderId);
    const program = await this.programOf(this.rootOf(order.projectId), row.remote, this.withNow(order.projectId, row.remote));
    if (program === null) return null;
    const made = 'problem' in program ? program : await openRequest(program, branch, mainLine, text);
    const problem = 'problem' in made ? made.problem : made.oldText;
    if (problem !== null) this.o.log(`order ${order.orderId}: its request at ${row.remote.name} was not ${'problem' in made ? 'made' : 'renewed'}: ${problem}`);
    return 'problem' in made ? { address: null, problem: made.problem } : { address: { address: made.address, opens: 'request' }, problem: null };
  }

  // Close the request of an order that was cancelled, with the program the owner named. Its address, or null where nothing was closed.
  closeThere(order: OrderRow): Promise<string | null> {
    return this.inTurn(order.orderId, async () => {
      const row = orderRequestOf(this.db, order.orderId);
      if (!row || row.sent === null || row.seen !== null) return null;
      const program = await this.programOf(this.rootOf(order.projectId), row.remote, this.withNow(order.projectId, row.remote));
      if (program === null) return null;
      const signal = AbortSignal.any([this.stopping.signal, AbortSignal.timeout(CLOSE_TIMEOUT_MS)]);
      const done = 'problem' in program ? program : await closeRequest({ ...program, signal }, this.treeOf(order.orderId).goesTo);
      if ('closed' in done) {
        recordClosedThere(this.db, order.orderId, true);
        return done.closed;
      }
      this.o.log(`order ${order.orderId}: its request at ${row.remote.name} was not closed: ${done.problem}`);
      return null;
    });
  }

  // The commits on the branch that are neither of the orders it holds (those carry their names) nor the main line's, which is at `line`.
  private async addedBySomebody(order: OrderRow, tip: string, line: string | null): Promise<number> {
    const base = this.startOf(order);
    const names = heldBy(this.db, order).map((o) => `--grep=Vigivela-Order: ${o.orderId}`);
    const root = this.rootOf(order.projectId);
    const listed = await gitOrThrow(root, ['rev-list', '--count', '--no-merges', '--invert-grep', '--fixed-strings', ...names, tip, `^${base}`, ...(line === null ? [] : [`^${line}`])]);
    return Number(listed.trim());
  }

  // What the owner runs in their own terminal, where git can ask them: the same push. Null where that would not help.
  terminalPush(order: OrderRow): { cwd: string; args: string[]; commit: string } | null {
    const row = orderRequestOf(this.db, order.orderId);
    const tree = this.treeOf(order.orderId);
    if (!row || row.problem !== 'login' || tree.delivered === null) return null;
    if (this.hasToken(order.projectId)) return null;
    const args = pushArguments(row.remote.name, { commit: tree.delivered, branch: tree.goesTo }, this.optionsFor(order.projectId, row.remote, tree.mainLine, this.textOf(order))).filter((a) => a !== '--porcelain');
    return { cwd: this.rootOf(order.projectId), args, commit: tree.delivered };
  }

  // The owner pushed it from their terminal.
  pushedByOwner(order: OrderRow, commit: string, address: string | null): Promise<void> {
    return this.inTurn(order.orderId, async () => {
      if (this.treeOf(order.orderId).delivered !== commit) return;
      // The service itself is still not let in.
      this.closed.add(order.projectId);
      await this.sent(order, commit, address, this.textOf(order));
    });
  }

  // --- What became of it -----------------------------------------------------------

  // Look at the remote for an order whose branch is there, or send a branch whose time has come again. Where the request
  // was merged, or closed without that, it is only told: the engine writes it down when it closes the order.
  async look(order: OrderRow): Promise<RequestNews | null> {
    if (this.o.left(order.orderId)) return null;
    const row = orderRequestOf(this.db, order.orderId);
    if (row?.problem === 'unreachable') {
      if ((row.nextTry ?? '') <= this.o.now()) await this.send(order);
      return null;
    }
    if (!row) return null;
    if (row.problem !== null && row.problem !== 'secret') await this.sentByHand(order, row);
    return this.inTurn(order.orderId, async () => {
      const now = orderRequestOf(this.db, order.orderId);
      const of = this.treeOf(order.orderId).delivered;
      if (!now || of === null || now.sent === null || now.problem !== null) return null;
      const became = await this.lookThere(order, now);
      return became && { of, became };
    });
  }

  // The owner pushed the branch in their own way: their git noted that here.
  private async sentByHand(order: OrderRow, row: OrderRequestRow): Promise<void> {
    const { goesTo: branch, delivered } = this.treeOf(order.orderId);
    if (delivered === null || (await commitOf(this.rootOf(order.projectId), mainThere(row.remote, branch))) !== delivered) return;
    await this.pushedByOwner(order, delivered, null);
  }

  private async lookThere(order: OrderRow, row: OrderRequestRow): Promise<Merged | 'closed' | null> {
    const { orderId, projectId } = order;
    const tree = this.treeOf(orderId);
    const tip = tree.delivered;
    if (tip === null) return null;
    const root = this.rootOf(projectId);
    let there = row.there ?? tip;
    let gone = row.gone;
    if (!this.closed.has(projectId) && (await this.asks(root, row.remote, projectId))) this.closed.add(projectId);
    if (!this.closed.has(projectId)) {
      const reach = await this.reachOf(root, projectId, row.remote);
      // The branch first: one that is merged and deleted in between is then seen in the main line.
      const branch = 'kind' in reach ? reach : await branchThere(root, reach, tree.goesTo);
      let problem: RemoteProblem | null = 'kind' in branch ? branch : null;
      if (!('kind' in reach) && !('kind' in branch)) {
        if (branch.commit !== null && branch.commit !== there) {
          const fetched = await fetchBranch(root, reach, tree.goesTo);
          if ('kind' in fetched) problem = fetched;
          else there = fetched.commit;
        }
        problem ??= await fetchMain(root, reach, tree.mainLine);
        if (problem === null) gone = branch.commit === null;
      }
      if (problem !== null) {
        this.o.log(`order ${orderId}: ${row.remote.name} could not be looked at (${problem.kind}): ${problem.detail}`);
        // Until a push goes through, or the service starts anew.
        if (problem.kind !== 'login') return null;
        this.closed.add(projectId);
      }
    }
    const line = mainThere(row.remote, tree.mainLine);
    const at = await commitOf(root, line);
    for (const commit of at === null ? [] : new Set([there, tip])) {
      const seen = await mergedInto(root, line, { tip: commit, base: this.startOf(order), before: row.mainBefore, orderId, once: row.offers <= 1 });
      if (seen === null) continue;
      // Once it is merged, the main line holds their commits too: they are counted against what it was before the merge.
      const before = seen.how === 'merged' ? (seen.commit === commit ? null : await commitOf(root, `${seen.commit}^`)) : at;
      return { ...seen, there, added: there === row.there ? row.added : await this.addedBySomebody(order, commit, before) };
    }
    // What the content does not show, the service says where the owner's program asks it.
    const program = await this.programOf(root, row.remote, this.withNow(projectId, row.remote));
    if (program !== null) {
      const told = 'problem' in program ? program : await findRequest(program, tree.goesTo);
      if (told !== null && 'problem' in told) this.o.log(`order ${orderId}: its request at ${row.remote.name} could not be looked at: ${told.problem}`);
      else if (told?.state === 'merged') return { commit: told.commit ?? at ?? there, how: 'told', there, added: there === row.there || at === null ? row.added : await this.addedBySomebody(order, there, at) };
      else if (told?.state === 'closed') {
        recordClosedThere(this.db, orderId, true);
        return 'closed';
      } else if (told !== null) {
        updateOrderRequest(this.db, orderId, { address: told.address, opens: 'request', notOpened: null });
        recordClosedThere(this.db, orderId, false);
      }
      else if (row.opens !== 'request' && !gone) {
        const made = await this.opened(order, row, this.textOf(order));
        updateOrderRequest(this.db, orderId, { ...(made?.address ?? {}), notOpened: made?.problem ?? null });
        if (made?.address) recordClosedThere(this.db, orderId, false);
      }
    }
    if (at === null) return null;
    updateOrderRequest(this.db, orderId, { there, gone, added: there === row.there ? row.added : await this.addedBySomebody(order, there, at), clash: await this.clash(root, orderId, at, there) });
    return null;
  }

  private async clash(root: string, orderId: string, line: string, tip: string): Promise<string[]> {
    const pair = `${line} ${tip}`;
    const last = this.clashes.get(orderId);
    if (last?.pair === pair) return last.files;
    const files = await clashBetween(root, line, tip);
    this.clashes.set(orderId, { pair, files });
    return files;
  }

  // Before an order is worked on again: what somebody added to its branch there comes in, as far as it is known. Null when it is in.
  async bringIn(order: OrderRow): Promise<string | null> {
    return this.inTurn(order.orderId, async () => {
      const row = orderRequestOf(this.db, order.orderId);
      const tree = this.treeOf(order.orderId);
      if (!row || row.there === null) return null;
      const root = this.rootOf(order.projectId);
      const head = await commitOf(root, `refs/heads/${tree.branch}`);
      if (head !== null && (await isAncestor(root, row.there, head))) return null;
      const joined = await this.o.trees.join(order, row.there, `what was added at ${row.remote.name}`);
      return joined.kind === 'joined' ? null : joined.kind === 'conflict' ? `it and the order changed the same place in ${joined.files.join(', ')}` : joined.detail;
    });
  }
}

// The text of the request of an order, or of all the orders its branch holds.
export function textOf(db: Database, order: OrderRow, now: string): RequestText {
  const results = heldBy(db, order).map((o) => {
    const workOrder = getRevision(db, o.orderId, o.revision)?.workOrder;
    if (!workOrder) throw new Error(`Order ${o.orderId} has no work order.`);
    return { report: reportDraft(db, o), workOrder, originalRequest: o.originalRequest, place: seriesOf(db, o.orderId)?.place.place ?? 0 };
  });
  const [only] = results;
  const recent = recentFaults(db, order.projectId, now);
  if (results.length === 1 && only) return requestText(only.report, only.workOrder, only.originalRequest, recent);
  return seriesText(seriesOf(db, order.orderId)?.series.title ?? order.originalRequest, orderTreeOf(db, order.orderId)?.goesTo ?? '', results, recent);
}

// --- In words -------------------------------------------------------------------------

// Why an order waits whose result goes to a remote, from what is on record.
export function requestWait(tree: OrderTreeRow, row: OrderRequestRow, files: string, passed = 'The result passed every criterion'): Waits {
  const { remote } = row;
  const word = requestWord(remote.service);
  const place = placeWord(remote);
  const commit = `(commit ${(tree.delivered ?? '').slice(0, 12)})`;
  const here = `${passed} and is on the branch ${tree.branch} ${commit} on this machine; its files are in ${files}.`;
  const lacks = tree.ignored.length > 0 ? ` Not on the branch, because git ignores them: ${tree.ignored.join(', ')}. When the order closes they are kept on this machine, and its status names the place.` : '';
  const ended = (text: string): string => text.replace(/[.\s]*$/, '');
  if (row.problem !== null) {
    const detail = ended(row.problemDetail ?? '');
    const said: Record<NonNullable<OrderRequestRow['problem']>, Waits> = {
      login: { cause: 'push_needs_login', detail: `${here} It was not sent to ${place}, because the login there needs you: ${detail}.` },
      unreachable: { cause: 'push_waits', detail: `${here} ${place} could not be reached (${detail}); it is sent as soon as that works.` },
      moved: { cause: 'push_refused', detail: `${here} It was not sent to ${place}: ${detail}.` },
      refused: { cause: 'push_refused', detail: `${here} ${place} did not take it: ${detail}.` },
      secret: { cause: 'secret_found', detail: `${here} Nothing was sent to ${place}, because it holds what may be a secret: ${detail}.` },
    };
    return { ...said[row.problem], detail: `${said[row.problem].detail}${lacks}` };
  }
  if (row.sent === null) return { cause: 'not_taken_in', detail: `${here}${lacks}` };
  const others = row.added > 0 ? ` ${row.added} commit(s) by somebody else are on that branch too; Vigivela did not check them.` : '';
  if (row.gone) return { cause: 'request_gone', detail: `The branch ${tree.goesTo} is no longer at ${place}, and ${tree.mainLine} there does not show the order.${lacks}` };
  if (row.clash.length > 0) return { cause: 'request_clash', detail: `${passed}, but ${tree.mainLine} at ${place} has moved on: it and the branch ${tree.goesTo} change the same place in ${row.clash.join(', ')}.${others}${lacks}` };
  if (row.opens === 'request') return { cause: 'request_open', detail: `${passed}. Its ${word} at ${place} waits for you to merge it.${others}${lacks}` };
  return { cause: 'request_to_open', detail: `${passed} and is on the branch ${tree.goesTo} ${commit} at ${place}. Its ${word} is not opened yet${row.notOpened === null ? '' : ` (${ended(row.notOpened)})`}.${others}${lacks}` };
}

// What stands in the place of return and cancel for a result that later ones may stand on.
export const inSeriesInstead = (series: string): string => `vigivela series add ${series} "<what to change>" to have something changed, or vigivela series cancel ${series} "<reason>"`;

// What the owner does then.
// `commands`: what may be decided on the result. `series`: the one it is the last of, whose orders go in together.
export function requestNext(cause: string, facts: { orderId: string; at: string; row: OrderRequestRow; mainLine: string; branch: string; looksByItself: boolean; hasToken: boolean; commands: readonly string[]; series: string | null }): string {
  const { orderId, at, row, mainLine, branch, looksByItself, hasToken, commands, series } = facts;
  const word = requestWord(row.remote.service);
  const place = placeWord(row.remote);
  const cancel = `vigivela cancel ${orderId} "<reason>" ${at}`;
  const back = commands.includes('return')
    ? `vigivela return ${orderId} "<reason>" ${at} to have it worked on again, or ${cancel}`
    : series !== null
      ? inSeriesInstead(series)
      : cancel;
  const here = `vigivela take ${orderId} ${at} to bring it into ${mainLine} on this machine instead`;
  const notices = looksByItself ? 'Vigivela notices the merge and closes the order.' : `Vigivela sees the merge once you have fetched it (git fetch), since the login at ${place} needs you.`;
  switch (cause) {
    case 'request_open':
      return `Look at the ${word} and merge it: ${row.address ?? ''}. ${notices} To try the result first: vigivela open ${orderId}. Or ${back}.`;
    case 'request_to_open':
      return `${row.address === null ? `Open a ${word} for the branch ${branch} at ${place}` : `Open the ${word} (its address, with everything filled in, is under "${requestLabel(row.remote.service)}" in vigivela status ${orderId})`}, and merge it when you are content. ${notices} To try the result first: vigivela open ${orderId}. Or ${back}.`;
    case 'request_clash':
      return `Bring ${mainLine} into the branch ${branch} yourself and push it, or have it done where you merge. Or ${back} and place the order again.`;
    case 'request_gone':
      return `Was it merged? If so: vigivela take ${orderId} ${at} --merged. If not: ${back}.`;
    case 'push_needs_login':
      if (hasToken) return `Put the token right, or name another one (vigivela config delivery --credential <store>:<name>), then vigivela push ${orderId}. Or ${here}, ${back}.`;
      return `Run this in a terminal, where git can ask you: vigivela push ${orderId}. Or ${here}, ${back}.`;
    case 'push_waits':
      return `Send the branch to ${place} at ${row.nextTry ?? 'the next try'}. To have it now: vigivela push ${orderId}; or ${here}.`;
    case 'secret_found':
      return `Look at the places named. If they hold no secret: vigivela push ${orderId} --anyway ${at}. Else ${back}.`;
    default:
      return `Put that right, then vigivela push ${orderId}. Or ${here}, ${back}.`;
  }
}
