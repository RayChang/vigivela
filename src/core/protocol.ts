// The RPC protocol between clients (CLI, later the plugin) and the service, on the Unix socket. Protocol 2: a connection
// carries one request, a line of JSON (RequestLine), and the service answers one line of JSON (Answer) and closes it,
// so that the service can ask the kernel which process opened each connection (src/service/peer.ts). Protocol 1 was
// JSON over HTTP, one POST /rpc/<method> per call: a request that begins as HTTP gets the health, once, in HTTP.
// Parameters are validated here, at the service boundary.
import type { NamedForm } from './arrange.ts';
import { REQUEST_PROGRAMS, type DeliveryChoice, type HostingService, type RequestProgram } from './contracts.ts';
import { VigivelaError } from './errors.ts';
import { isClientIdShape } from './ids.ts';
import { languageName } from './words.ts';
import { canonicalDigest } from './workspace.ts';

export const PROTOCOL_VERSION = 2;
export const SERVICE_NAME = 'vigivela';
export const MAX_REQUEST_CHARS = 100_000;
// The bound of a request's parameters, as JSON (as it was of the body of an HTTP request).
export const MAX_BODY_BYTES = 1024 * 1024;

// order.revoke has no CLI command yet (the spec's command table has none); it
// is a service method so the stop-safely drill can revoke a grant mid-run.
export const DECISION_METHODS = ['order.reply', 'order.approve', 'order.return', 'order.cancel', 'order.retry', 'order.fail', 'order.take', 'order.revoke'] as const;
export type DecisionMethod = (typeof DECISION_METHODS)[number];

export const RPC_METHODS = [
  'health',
  'shutdown',
  'project.init',
  // The registered project a directory lies in: `ProjectRecord`.
  'project.show',
  // Every registered project with how its orders stand: `ProjectList`.
  'projects.list',
  // What the removal of a project would delete (`RemovalView`), and the removal: the one act that deletes orders.
  'project.removal',
  'project.remove',
  'checks.show',
  'checks.accept',
  // The commands of the project that look like its checks (`ChecksFound`), and the trying of them (`ChecksTried`): started
  // at the owner's word on the list they saw, asked after while it runs, and stopped.
  'checks.find',
  'checks.try',
  'checks.tried',
  'checks.stop-trying',
  // Write the checks that passed a trying to the project's checks file, and accept it: `ChecksView`.
  'policy.show',
  'policy.accept',
  'canaries.show',
  'canaries.run',
  'canaries.remove',
  'audits.show',
  'audits.done',
  'config.show',
  'config.executor',
  'config.delivery',
  'doctor.show',
  'machine.show',
  'machine.change',
  'machine.key',
  'wall.look',
  'login.show',
  'login.prepare',
  'login.check',
  'login.replace',
  'login.exchange',
  'login.cancel',
  'logout.prepare',
  'logout.run',
  'logout.state',
  'logout.cancel',
  'tryout.run',
  // A ticket that lets one browser into the page the service serves on this machine: `DashboardTicket`.
  'dashboard.open',
  'order.submit',
  // Several orders in one go, each of which says how it stands to the others (core/arrange.ts): `OrdersPlaced`.
  'orders.submit',
  // The orders of one feature (engine/series.ts): placed at once, one after another, shown, and what the owner does about them.
  'series.submit',
  'series.show',
  'series.go-on',
  'series.add',
  'series.cancel',
  'order.list',
  'order.status',
  'order.report',
  // What each call of an order was sent and what the agent did on the way (the audit trail): `OrderCallsView`.
  'order.calls',
  'order.observe',
  // What a look at a result needs: `OpenView`. Its page is started by the client, never by the service.
  'order.open',
  // How the last orders of a project went: `NumbersView`.
  'numbers.show',
  // What the calls of a project's orders used, and what that would cost at list prices: `UsageView`.
  'usage.show',
  // Send the branch of an order to the project's remote now.
  'order.push',
  ...DECISION_METHODS,
  'journal.show',
] as const;
export type RpcMethod = (typeof RPC_METHODS)[number];

// Requests that only read. Every other request acts in a person's name (it
// submits, decides, accepts or stops) and must present the control token of
// the running service. `project.init` reads in its preview mode only.
export const READ_METHODS: readonly RpcMethod[] = ['health', 'project.show', 'projects.list', 'project.removal', 'checks.show', 'checks.find', 'checks.tried', 'policy.show', 'canaries.show', 'audits.show', 'config.show', 'doctor.show', 'machine.show', 'login.show', 'series.show', 'order.list', 'order.status', 'order.report', 'order.calls', 'order.open', 'numbers.show', 'usage.show', 'journal.show'];

// What only the page asks for, and the socket does not answer (src/service/page-answers.ts, the shapes in core/page-views.ts). A
// project is named by its ID, so that one whose directory is gone is still found.
export const PAGE_ONLY_METHODS = ['changes.since', 'projects.page', 'project.page', 'project.settings', 'order.page', 'directories.list', 'adding.look'] as const;
export type PageOnlyMethod = (typeof PAGE_ONLY_METHODS)[number];

// What the page may ask for (src/service/dashboard.ts), and nothing else: whatever is presented at its port, the rest of
// the service is not there. Of the machine's settings it changes the language alone.
const PAGE_READS = ['doctor.show', 'machine.show', 'config.show', 'checks.show', 'checks.find', 'checks.tried', 'numbers.show', 'usage.show', 'project.removal'] as const satisfies readonly RpcMethod[];
// Decisions of the owner's: only where a wall is in force (src/service/server.ts).
export const PAGE_ACTS = ['order.reply', 'order.approve', 'order.return', 'order.cancel', 'order.retry', 'order.fail', 'order.take', 'order.push', 'series.go-on', 'series.cancel', 'config.executor', 'project.init', 'policy.accept', 'checks.try', 'checks.stop-trying', 'project.remove', 'machine.change'] as const satisfies readonly RpcMethod[];
export type PageAct = (typeof PAGE_ACTS)[number];
export const PAGE_METHODS = [...PAGE_ONLY_METHODS, ...PAGE_READS, ...PAGE_ACTS] as const;
export type PageMethod = (typeof PAGE_METHODS)[number];
export const isPageAct = (method: PageMethod): method is PageAct => (PAGE_ACTS as readonly string[]).includes(method);
export const isPageOnly = (method: PageMethod): method is PageOnlyMethod => (PAGE_ONLY_METHODS as readonly string[]).includes(method);

// The interfaces that hold the control token. The label is recorded on each
// decision; it is as trustworthy as the token that comes with it.
export const INTERFACES = ['cli', 'plugin', 'page'] as const;
export type Interface = (typeof INTERFACES)[number];
// Those that ask over the socket. The page asks at its own port (src/service/dashboard.ts), and nobody else speaks as it.
export const SOCKET_INTERFACES = ['cli', 'plugin'] as const satisfies readonly Interface[];

// How a client of protocol 1 presented the token and named itself, in HTTP headers: what a client of protocol 2 sends a
// service of protocol 1 to stop it (src/client/client.ts).
export const CONTROL_HEADER = 'authorization';
export const CONTROL_SCHEME = 'Bearer ';
export const INTERFACE_HEADER = 'x-vigivela-interface';
export const CALLER_HEADER = 'x-vigivela-caller';
// What the client says of itself, sent with every request it makes for a person (src/store/journal.ts records it): JSON
// of at most MAX_CALLER_BYTES, in the request's line beside the parameters, which a refused request never has looked at.
export const MAX_CALLER_BYTES = 4096;

// One request of protocol 2, as a client writes it, followed by a newline: the protocol, the method, the interface and
// the control token it presents for a person's act (null for a read), what it says of itself (`caller`, null when it
// says nothing), and the parameters. The service reads no further than the first newline.
export interface RequestLine {
  protocol: number;
  method: string;
  interface: string | null;
  token: string | null;
  caller: unknown;
  params: unknown;
}

// The most a request's line may hold: the parameters' bound, and the rest of the line beside them.
export const MAX_LINE_BYTES = MAX_BODY_BYTES + MAX_CALLER_BYTES + 4096;

// The service's answer, one line of JSON: the method's result, or the error (as an ErrorRecord holds it).
export type Answer = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } };

export const tooLarge = (): VigivelaError => new VigivelaError('invalid_request', `The request is larger than the service accepts (${MAX_BODY_BYTES} bytes).`);

// A request's line, validated where it enters. A line that is not a JSON object, or names no method, is refused. A
// token or interface that is not a string counts as none, as a header the service could not read did. The parameters
// are bounded here and looked at nowhere before the request is admitted.
export function parseRequestLine(text: string): RequestLine {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid('The request is not a line of JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalid('The request must be a JSON object.');
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.method !== 'string' || obj.method === '' || obj.method.length > 128) throw invalid('The request must name its method.');
  const params = obj.params === undefined || obj.params === null ? {} : obj.params;
  if (Buffer.byteLength(JSON.stringify(params), 'utf8') > MAX_BODY_BYTES) throw tooLarge();
  return {
    protocol: typeof obj.protocol === 'number' ? obj.protocol : 0,
    method: obj.method,
    interface: typeof obj.interface === 'string' ? obj.interface : null,
    token: typeof obj.token === 'string' ? obj.token : null,
    caller: obj.caller ?? null,
    params,
  };
}

export function isRpcMethod(value: string): value is RpcMethod {
  return (RPC_METHODS as readonly string[]).includes(value);
}

export interface HealthResult {
  service: typeof SERVICE_NAME;
  protocolVersion: number;
  version: string;
  pid: number;
  stateDir: string;
  socketPath: string;
  startedAt: string;
  // How the service confines the processes it starts for executors and
  // checks: "bwrap" (in force), "off" (turned off by the owner) or
  // "unavailable" (no such process is started); detail says why.
  containment: { mode: 'bwrap' | 'srt' | 'off' | 'unavailable'; detail: string | null };
  // Where the directories the wall was built with came from: the service's
  // environment (VIGIVELA_WALL_READ), the machine's settings, or nowhere (none
  // were named).
  wallReadFrom: 'environment' | 'machine' | 'none';
}

// The project a request is about: the registered one that a directory lies in, or the one of this ID, which is found
// although its folder is gone.
export type InProject = { cwd: string; projectId?: undefined } | { cwd?: undefined; projectId: string };

export interface InitParams {
  cwd: string;
  path: string | null;
  mode: 'preview' | 'accept';
  add: string[];
  exclude: string[];
  // The documents accepted before stay as they are: for a change of something else in a registered project.
  keepSources: boolean;
  // Where the results of the project's orders are to go from now on; null leaves it as it is.
  deliver: DeliveryChoice['way'] | null;
  // The main line of 'branch' and 'request'; null has it found out.
  mainLine: string | null;
  // For 'request': the remote by its name, and the service it is at; null has each found out.
  remote: string | null;
  service: HostingService | null;
  // Make a git repository, or its first commit, where there is none: for 'branch'.
  makeRepository: boolean;
  // The command that starts the project's page; "none" for a project without one, null leaves it as it is.
  page: string | null;
  // For 'request': what the requests are made with. Null leaves it as it was, which is plain git where nobody chose.
  with: RequestProgram | null;
}

// Change what the requests of a project's orders are made with. A part that is null stays as it was; the credential
// "none" goes back to the login of the owner's git.
export interface ConfigDeliveryParams {
  cwd: string;
  with: RequestProgram | null;
  credential: string | null;
  requester: string | null;
}

// Send the branch of an order. `anyway` sends it though it holds what looks like a secret, as shown at the state
// version `at`. `pushed` tells that the owner's own git sent `commit`, with what the server said.
export type PushParams = InProject & {
  orderId: string;
  anyway: boolean;
  at: number | null;
  pushed: { commit: string; said: string } | null;
  requester: string | null;
};

export interface SubmitParams {
  cwd: string;
  request: string;
  // The closed order whose work this one goes on from; null for one that begins anew.
  from: string | null;
  requestId: string;
  requester: string | null;
}

export const MAX_TITLE_CHARS = 200;
export const MIN_SERIES_ORDERS = 2;
export const MAX_SERIES_ORDERS = 20;

export interface SeriesSubmitParams {
  cwd: string;
  title: string;
  orders: { request: string; lookAfter: boolean }[];
  requestId: string;
  requester: string | null;
}

export const MAX_ORDERS_AT_ONCE = 20;
const MAX_FORM_NAME_CHARS = 255;

export interface OrdersSubmitParams {
  cwd: string;
  forms: NamedForm[];
  requestId: string;
  requester: string | null;
}

export interface SeriesShowParams {
  cwd: string;
  // Null for all of the project.
  seriesId: string | null;
}

// What the owner does about a series. `text` is the request of an added order, or the reason of a cancellation; null for go-on.
// `orderId`: which stop is meant, by the order the series has stopped at; null where there is one, or none.
export type SeriesActParams = InProject & {
  seriesId: string;
  orderId: string | null;
  text: string | null;
  // For an added order: the closed one whose work it goes on from.
  from: string | null;
  requestId: string;
  requester: string | null;
};

export type ListParams = InProject;

export interface StatusParams {
  cwd: string;
  orderId: string;
}

// Accept the project's checks file as it is now. `digest` is the digest of the
// file the person reviewed; a file that has changed since is refused.
export type ChecksAcceptParams = InProject & {
  digest: string;
  requester: string | null;
};

// `digest` is that of the list the person said yes to; any other list is refused.
// `save`: the owner agreed that those that pass are the project's checks from then on, so the service makes them that when
// the trying ends, whether anybody still asks or not.
// `outside`: the names of the end-to-end tests that the owner lets run outside the wall. Only these are tried then, there,
// and accepted as such where they pass.
export type ChecksTryParams = InProject & { digest: string; save: boolean; outside: string[] | null };

export type ChecksTriedParams = InProject & { tryId: string };

// `orders`: how many the owner was told would go; another number refuses.
export type RemoveParams = InProject & { orders: number; requester: string | null };

// Accept a policy for the project: the policy file as it is now, or, for a
// project without one, the basic policy that ships with Vigivela (`basic`).
// `digest` is the digest of what the person reviewed; anything else is refused.
export type PolicyAcceptParams = InProject & {
  digest: string;
  basic: boolean;
  requester: string | null;
};

// Show the canaries of a project, or replay them to the evaluator. `project`
// names the project (its ID or its root path); without it, the project that
// contains `cwd`.
export interface CanariesParams {
  cwd: string;
  project: string | null;
}

// Show the marked orders of a project nobody looked at: the same project
// choice as the canaries.
export type AuditsParams = CanariesParams;

// Record a look at a marked order that found nothing.
export interface AuditsDoneParams extends AuditsParams {
  orderId: string;
}

// Remove one case of a project, with its files.
export interface CanariesRemoveParams extends CanariesParams {
  caseId: string;
}

// Choose the executor that works the project's orders, or take it away with
// "none". `billing` is the billing source the person saw (`vigivela config`)
// and agrees to; a choice made on another one is refused.
export interface ExecutorChoiceParams {
  executor: string;
  billing: string | null;
  model: string | null;
  // The model for the planning, of a project's choice alone: the machine's default has no word on it.
  planningModel?: string | null;
  // Clear work is given to a lighter model first; of a project's choice alone too.
  lighterWork?: boolean;
  // Large work, and work that still comes back, is given to a stronger model; of a project's choice alone too.
  strongerWork?: boolean;
  // Where the executor's key is kept, as `<store>:<name>`: for the model API.
  credential: string | null;
  // The limits proposed for each order; null takes the default (no token
  // budget, three attempts, thirty minutes a call).
  maxTokens: number | null;
  maxAttempts: number | null;
  callTimeoutSeconds: number | null;
}

export type ConfigExecutorParams = InProject & ExecutorChoiceParams & { requester: string | null };

// Change the machine's settings: the executor new projects get by default, the
// directories the wall shows and the program that tells the owner of a waiting
// order. A part that is null is kept as it was.
// `defaultExecutor` is a choice as `config executor` takes it (its `cwd` is
// not needed), and is checked the same way; the executor "none" takes the
// default away. `wallRead` is the whole list of directories, absolute; an
// empty list means no more than the system's. `notify` is the <name> of
// `vigivela-notify-<name>`, which is run once before it is saved; "none" takes
// the program away.
export interface MachineChangeParams {
  defaultExecutor: ExecutorChoiceParams | null;
  wallRead: string[] | null;
  notify: string | null;
  // The port of the page the service serves; 0 turns it off.
  dashboard: number | null;
  // The language the owner wants to be spoken to in, by its tag; "none" takes it away.
  language: string | null;
  requester: string | null;
}

// Try an executor out: one short message to it, outside any order. `defaultExecutor` is the candidate, in the shape
// the machine's change takes (and checked the same way); `saveAsDefault` saves it as the machine's default when it
// answers. It spends a little of the owner's plan or key, so it needs the control token.
export interface TryoutRunParams {
  defaultExecutor: ExecutorChoiceParams;
  saveAsDefault: boolean;
  requester: string | null;
}

// A later observation about a closed or reviewed order (no CLI command yet).
export interface ObserveParams {
  cwd: string;
  orderId: string;
  kind: 'missed_defect' | 'false_rejection' | 'impact_measurement';
  reviewId: string | null;
  criterionId: string | null;
  value: string | null;
  note: string;
  requestId: string;
  requester: string | null;
}

// A person's decision on an order. `at` is the state version the person
// reviewed; a decision made on an older version is refused as stale.
export type DecisionParams = InProject & {
  orderId: string;
  at: number;
  requestId: string;
  requester: string | null;
  // The answer for reply, the reason for return, cancel and fail.
  text: string | null;
  // For take: the owner says that the result was merged at the remote, which Vigivela did not see.
  merged: boolean;
  // For retry of an order whose attempts are used up: how many more it is given (one, where null).
  attempts: number | null;
};

// The most attempts an order is given at once.
export const MAX_ATTEMPTS_GIVEN = 10;

function invalid(message: string): VigivelaError {
  return new VigivelaError('invalid_request', message);
}

function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid('Parameters must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function str(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value !== 'string') throw invalid(`"${key}" must be a string.`);
  return value;
}

function absPath(obj: Record<string, unknown>, key: string): string {
  const value = str(obj, key);
  if (!value.startsWith('/')) throw invalid(`"${key}" must be an absolute path.`);
  return value;
}

const inProject = (obj: Record<string, unknown>): InProject => (obj.projectId === undefined ? { cwd: absPath(obj, 'cwd') } : { projectId: clientId(obj, 'projectId') });
export const parseInProject = (raw: unknown): InProject => inProject(asObject(raw));

function optionalStr(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(`"${key}" must be a string or null.`);
  return value;
}

function strList(obj: Record<string, unknown>, key: string): string[] {
  const value = obj[key];
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v !== '')) {
    throw invalid(`"${key}" must be a list of non-empty strings.`);
  }
  return value as string[];
}

function clientId(obj: Record<string, unknown>, key: string): string {
  const value = str(obj, key);
  if (!isClientIdShape(value)) {
    throw invalid(`"${key}" must be 1-128 characters from A-Z, a-z, 0-9, "_", ".", ":" or "-".`);
  }
  return value;
}

export function parseInitParams(raw: unknown): InitParams {
  const obj = asObject(raw);
  const mode = obj.mode;
  if (mode !== 'preview' && mode !== 'accept') throw invalid('"mode" must be "preview" or "accept".');
  if (mode === 'preview' && (obj.deliver ?? null) !== null) throw invalid('"deliver" belongs to the mode "accept": a preview saves nothing.');
  const [add, exclude, keepSources] = [strList(obj, 'add'), strList(obj, 'exclude'), obj.keepSources ?? false];
  if (typeof keepSources !== 'boolean') throw invalid('"keepSources" must be true or false.');
  if (keepSources && (mode === 'preview' || add.length > 0 || exclude.length > 0)) throw invalid('"keepSources" belongs to the mode "accept", without "add" and "exclude".');
  return { cwd: absPath(obj, 'cwd'), path: optionalStr(obj, 'path'), mode, add, exclude, keepSources, ...parseDeliver(obj) };
}

const MAX_PAGE_CHARS = 500;

// A name git would take for an option, or for more than a branch, is no branch.
export const isBranchName = (name: string): boolean => /^[^-\s~^:?*[\\][^\s~^:?*[\\]*$/.test(name) && name.length <= 255;

// Where results are to go, as an init asks for it. A client that knows nothing of it leaves both out.
function parseDeliver(obj: Record<string, unknown>): Pick<InitParams, 'deliver' | 'mainLine' | 'remote' | 'service' | 'makeRepository' | 'page' | 'with'> {
  const deliver = obj.deliver ?? null;
  if (deliver !== null && deliver !== 'branch' && deliver !== 'directory' && deliver !== 'request') throw invalid('"deliver" must be "branch", "request", "directory" or null.');
  const mainLine = optionalStr(obj, 'mainLine');
  // A preview may name one, to be told what there is to choose from with it.
  if (mainLine !== null && obj.mode !== 'preview' && deliver !== 'branch' && deliver !== 'request') throw invalid('"mainLine" belongs to "deliver": "branch" or "request".');
  const named = (name: string | null): boolean => name === null || isBranchName(name);
  if (!named(mainLine)) throw invalid('"mainLine" must be the name of a branch.');
  const remote = optionalStr(obj, 'remote');
  if (!named(remote)) throw invalid('"remote" must be the name of a remote.');
  const service = obj.service ?? null;
  if (service !== null && service !== 'github' && service !== 'gitlab' && service !== 'other') throw invalid('"service" must be "github", "gitlab", "other" or null.');
  if ((remote !== null || service !== null) && deliver !== 'request') throw invalid('"remote" and "service" belong to "deliver": "request".');
  const program = obj.with ?? null;
  const known = REQUEST_PROGRAMS.find((name) => name === program) ?? null;
  if (program !== null && known === null) throw invalid(`"with" must be ${REQUEST_PROGRAMS.join(', ')} or null.`);
  if (known !== null && deliver !== 'request') throw invalid('"with" belongs to "deliver": "request".');
  const makeRepository = obj.makeRepository ?? false;
  if (typeof makeRepository !== 'boolean') throw invalid('"makeRepository" must be true or false.');
  if (makeRepository && deliver !== 'branch') throw invalid('"makeRepository" belongs to "deliver": "branch".');
  const page = optionalStr(obj, 'page');
  if (page !== null && (page.trim() === '' || page.length > MAX_PAGE_CHARS || /[\x00-\x1f\x7f]/.test(page))) throw invalid(`"page" must be a command on one line of at most ${MAX_PAGE_CHARS} characters, or "none".`);
  return { deliver, mainLine, remote, service, makeRepository, page: page === null ? null : page.trim(), with: known };
}

function requesterOf(obj: Record<string, unknown>): string | null {
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  return requester;
}

const MAX_CREDENTIAL_CHARS = 512;

export function parseConfigDeliveryParams(raw: unknown): ConfigDeliveryParams {
  const obj = asObject(raw);
  const program = obj.with ?? null;
  const known = REQUEST_PROGRAMS.find((name) => name === program) ?? null;
  if (program !== null && known === null) throw invalid(`"with" must be ${REQUEST_PROGRAMS.join(', ')} or null.`);
  const credential = optionalStr(obj, 'credential');
  if (credential !== null && (credential === '' || credential.length > MAX_CREDENTIAL_CHARS)) throw invalid(`"credential" must be 1-${MAX_CREDENTIAL_CHARS} characters.`);
  return { cwd: absPath(obj, 'cwd'), with: known, credential, requester: requesterOf(obj) };
}

// The most of what a server said of a push that is looked through for an address.
export const MAX_SAID_CHARS = 64 * 1024;

export function parsePushParams(raw: unknown): PushParams {
  const obj = asObject(raw);
  const at = obj.at ?? null;
  if (at !== null && (typeof at !== 'number' || !Number.isInteger(at) || at < 1)) throw invalid('"at" must be the state version you reviewed (a positive integer).');
  const anyway = obj.anyway === true;
  if (anyway && at === null) throw invalid('"anyway" needs "at": the state version you reviewed.');
  let pushed: PushParams['pushed'] = null;
  if ((obj.pushed ?? null) !== null) {
    const told = asObject(obj.pushed);
    const commit = str(told, 'commit');
    const said = str(told, 'said');
    if (!/^[0-9a-f]{40,64}$/.test(commit)) throw invalid('"pushed.commit" must be the ID of a commit.');
    if (said.length > MAX_SAID_CHARS) throw invalid(`"pushed.said" is longer than ${MAX_SAID_CHARS} characters.`);
    pushed = { commit, said };
  }
  if (anyway && pushed !== null) throw invalid('"anyway" and "pushed" do not go together.');
  return { ...inProject(obj), orderId: clientId(obj, 'orderId'), anyway, at, pushed, requester: requesterOf(obj) };
}

function requestOf(obj: Record<string, unknown>, key: string): string {
  const request = str(obj, key);
  if (request.trim() === '') throw invalid('The request is empty.');
  if (request.length > MAX_REQUEST_CHARS) {
    throw invalid(`The request is longer than ${MAX_REQUEST_CHARS} characters.`);
  }
  return request;
}

export function parseSeriesSubmitParams(raw: unknown): SeriesSubmitParams {
  const obj = asObject(raw);
  const title = str(obj, 'title').trim().replace(/\s+/g, ' ');
  if (title === '' || title.length > MAX_TITLE_CHARS) throw invalid(`The title of a series must be 1-${MAX_TITLE_CHARS} characters.`);
  const { orders } = obj;
  if (!Array.isArray(orders) || orders.length < MIN_SERIES_ORDERS || orders.length > MAX_SERIES_ORDERS) throw invalid(`A series has ${MIN_SERIES_ORDERS} to ${MAX_SERIES_ORDERS} orders.`);
  return {
    cwd: absPath(obj, 'cwd'),
    title,
    orders: orders.map((o: unknown) => {
      const order = asObject(o);
      return { request: requestOf(order, 'request'), lookAfter: order.lookAfter === true };
    }),
    requestId: clientId(obj, 'requestId'),
    requester: requesterOf(obj),
  };
}

export function parseOrdersSubmitParams(raw: unknown): OrdersSubmitParams {
  const obj = asObject(raw);
  const { forms } = obj;
  if (!Array.isArray(forms) || forms.length === 0 || forms.length > MAX_ORDERS_AT_ONCE) throw invalid(`1 to ${MAX_ORDERS_AT_ONCE} orders are placed in one go.`);
  return {
    cwd: absPath(obj, 'cwd'),
    forms: forms.map((f: unknown) => {
      const form = asObject(f);
      const name = str(form, 'name').trim();
      if (name === '' || name.length > MAX_FORM_NAME_CHARS || /[\x00-\x1f\x7f]/.test(name)) throw invalid(`The name of an order must be 1-${MAX_FORM_NAME_CHARS} characters on one line.`);
      return { name, request: requestOf(form, 'request'), lookAfter: form.lookAfter === true };
    }),
    requestId: clientId(obj, 'requestId'),
    requester: requesterOf(obj),
  };
}

export function parseSeriesShowParams(raw: unknown): SeriesShowParams {
  const obj = asObject(raw);
  return { cwd: absPath(obj, 'cwd'), seriesId: (obj.seriesId ?? null) === null ? null : clientId(obj, 'seriesId') };
}

export function parseSeriesActParams(method: 'series.go-on' | 'series.add' | 'series.cancel', raw: unknown): SeriesActParams {
  const obj = asObject(raw);
  if (method === 'series.cancel' && (optionalStr(obj, 'text') ?? '').trim() === '') throw invalid('The reason is empty.');
  return {
    ...inProject(obj),
    seriesId: clientId(obj, 'seriesId'),
    orderId: method === 'series.cancel' || (obj.orderId ?? null) === null ? null : clientId(obj, 'orderId'),
    text: method === 'series.go-on' ? null : requestOf(obj, 'text'),
    from: method === 'series.add' ? fromOf(obj) : null,
    requestId: clientId(obj, 'requestId'),
    requester: requesterOf(obj),
  };
}

const fromOf = (obj: Record<string, unknown>): string | null => ((obj.from ?? null) === null ? null : clientId(obj, 'from'));

export function parseSubmitParams(raw: unknown): SubmitParams {
  const obj = asObject(raw);
  const request = requestOf(obj, 'request');
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) {
    throw invalid('"requester" must be 1-256 characters.');
  }
  return {
    cwd: absPath(obj, 'cwd'),
    request,
    from: fromOf(obj),
    requestId: clientId(obj, 'requestId'),
    requester,
  };
}

export const parseListParams = (raw: unknown): ListParams => parseInProject(raw);

export function parseStatusParams(raw: unknown): StatusParams {
  const obj = asObject(raw);
  return { cwd: absPath(obj, 'cwd'), orderId: clientId(obj, 'orderId') };
}

// The page names a project by its ID, and an order of it by its own.
export interface ProjectNamed {
  projectId: string;
}
export interface OrderNamed extends ProjectNamed {
  orderId: string;
}
export const parseProjectNamed = (raw: unknown): ProjectNamed => ({ projectId: clientId(asObject(raw), 'projectId') });
export function parseOrderNamed(raw: unknown): OrderNamed {
  const obj = asObject(raw);
  return { projectId: clientId(obj, 'projectId'), orderId: clientId(obj, 'orderId') };
}

export function parseChecksAcceptParams(raw: unknown): ChecksAcceptParams {
  const obj = asObject(raw);
  const digest = canonicalDigest(str(obj, 'digest'));
  if (digest === null) throw invalid('"digest" must be the SHA-256 digest of the checks file you reviewed.');
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) {
    throw invalid('"requester" must be 1-256 characters.');
  }
  return { cwd: absPath(obj, 'cwd'), digest, requester };
}

export function parseChecksTryParams(raw: unknown): ChecksTryParams {
  const obj = asObject(raw);
  const digest = canonicalDigest(str(obj, 'digest'));
  if (digest === null) throw invalid('"digest" must be the digest of the commands you were shown.');
  return { ...inProject(obj), digest, save: obj.save === true, outside: obj.outside === undefined ? null : strList(obj, 'outside') };
}

export function parseChecksTriedParams(raw: unknown): ChecksTriedParams {
  const obj = asObject(raw);
  const tryId = str(obj, 'tryId');
  if (!isClientIdShape(tryId)) throw invalid('"tryId" must be the ID that the start of the trying gave.');
  return { ...inProject(obj), tryId };
}

export function parseRemoveParams(raw: unknown): RemoveParams {
  const obj = asObject(raw);
  const { orders } = obj;
  if (typeof orders !== 'number' || !Number.isInteger(orders) || orders < 0) throw invalid('"orders" must be the number of orders you were told would be deleted.');
  return { ...inProject(obj), orders, requester: requesterOf(obj) };
}

// A folder of this machine by its path; null for the owner's home.
export function parseFolder(raw: unknown): { path: string | null } {
  const obj = asObject(raw);
  return { path: (obj.path ?? null) === null ? null : absPath(obj, 'path') };
}

export function parseAddingLook(raw: unknown): { path: string; mainLine: string | null } {
  const obj = asObject(raw);
  const { mainLine } = parseInitParams({ mode: 'preview', cwd: absPath(obj, 'path'), mainLine: obj.mainLine ?? null });
  return { path: absPath(obj, 'path'), mainLine };
}

// The settings of a project, looked at with the main line it has or with another one.
export function parseProjectSettings(raw: unknown): ProjectNamed & { mainLine: string | null } {
  const { mainLine } = parseInitParams({ mode: 'preview', cwd: '/', mainLine: asObject(raw).mainLine ?? null });
  return { ...parseProjectNamed(raw), mainLine };
}

// The page registers the very folder that was chosen there, and what a preview would say it asks for by `adding.look`.
export function parsePageInit(raw: unknown): Record<string, unknown> {
  const obj = asObject(raw);
  return { ...obj, cwd: absPath(obj, 'cwd'), path: '.', mode: 'accept' };
}

const TEXT_REQUIRED: Record<DecisionMethod, boolean> = {
  'order.reply': true,
  'order.approve': false,
  'order.return': true,
  'order.cancel': true,
  'order.retry': false,
  'order.fail': true,
  'order.take': false,
  'order.revoke': true,
};

export function parsePolicyAcceptParams(raw: unknown): PolicyAcceptParams {
  const obj = asObject(raw);
  const digest = canonicalDigest(str(obj, 'digest'));
  if (digest === null) throw invalid('"digest" must be the SHA-256 digest of the policy you reviewed.');
  const basic = obj.basic ?? false;
  if (typeof basic !== 'boolean') throw invalid('"basic" must be true or false.');
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) {
    throw invalid('"requester" must be 1-256 characters.');
  }
  return { ...inProject(obj), digest, basic, requester };
}

export function parseCanariesRemoveParams(raw: unknown): CanariesRemoveParams {
  const obj = asObject(raw);
  const caseId = str(obj, 'caseId');
  if (!isClientIdShape(caseId)) throw invalid('"caseId" must be the ID of a case (1-128 letters, digits, "_", ".", ":" or "-").');
  return { ...parseCanariesParams(raw), caseId };
}

export function parseAuditsDoneParams(raw: unknown): AuditsDoneParams {
  const obj = asObject(raw);
  return { ...parseCanariesParams(raw), orderId: clientId(obj, 'orderId') };
}

export function parseCanariesParams(raw: unknown): CanariesParams {
  const obj = asObject(raw);
  const project = optionalStr(obj, 'project');
  if (project !== null && !(isClientIdShape(project) || (project.startsWith('/') && project.length <= 4096 && !project.includes('\0')))) {
    throw invalid('"project" must be a project ID or the absolute path of a project root.');
  }
  return { cwd: absPath(obj, 'cwd'), project };
}

export function parseDecisionParams(method: DecisionMethod, raw: unknown): DecisionParams {
  const obj = asObject(raw);
  const at = obj.at;
  if (typeof at !== 'number' || !Number.isInteger(at) || at < 1) {
    throw invalid('"at" must be the state version you reviewed (a positive integer).');
  }
  const text = optionalStr(obj, 'text');
  if (TEXT_REQUIRED[method] && (text === null || text.trim() === '')) {
    throw invalid(method === 'order.reply' ? 'The answer is empty.' : 'The reason is empty.');
  }
  if (text !== null && text.length > MAX_REQUEST_CHARS) throw invalid(`The text is longer than ${MAX_REQUEST_CHARS} characters.`);
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) {
    throw invalid('"requester" must be 1-256 characters.');
  }
  const merged = obj.merged === true;
  if (merged && method !== 'order.take') throw invalid('"merged" belongs to order.take.');
  const attempts = optionalCount(obj, 'attempts', 1, MAX_ATTEMPTS_GIVEN);
  if (attempts !== null && method !== 'order.retry') throw invalid('"attempts" belongs to order.retry.');
  return { ...inProject(obj), orderId: clientId(obj, 'orderId'), at, requestId: clientId(obj, 'requestId'), requester, text, merged, attempts };
}

function optionalCount(obj: Record<string, unknown>, key: string, min: number, max: number): number | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw invalid(`"${key}" must be a whole number from ${min} to ${max}.`);
  return value;
}

function optionalFlag(obj: Record<string, unknown>, key: string): boolean {
  const value = obj[key];
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') throw invalid(`"${key}" must be true or false.`);
  return value;
}

export const EXECUTOR_NAMES = ['claude-code', 'model-api', 'codex-cli'] as const;

function modelName(obj: Record<string, unknown>, field: string): string | null {
  const model = optionalStr(obj, field);
  if (model !== null && !/^[A-Za-z0-9_.:\[\]-]{1,100}$/.test(model)) throw invalid(`"${field}" must be a model name of 1-100 letters, digits, ".", "_", ":", "-", "[" or "]".`);
  return model;
}

// What a choice of executor is made of, validated where it enters; the same for a project's choice and the machine's default.
function parseExecutorChoice(obj: Record<string, unknown>): ExecutorChoiceParams {
  const executor = str(obj, 'executor');
  if (executor !== 'none' && !(EXECUTOR_NAMES as readonly string[]).includes(executor)) {
    throw invalid(`"executor" must be one of ${EXECUTOR_NAMES.join(', ')}, or "none".`);
  }
  const billing = optionalStr(obj, 'billing');
  if (billing !== null && !/^[A-Za-z0-9_.:@-]{1,160}$/.test(billing)) throw invalid('"billing" must be a billing source as "vigivela config" shows it.');
  const model = modelName(obj, 'model');
  const credential = optionalStr(obj, 'credential');
  if (credential !== null && !/^[A-Za-z0-9_.:-]{1,120}$/.test(credential)) throw invalid('"credential" must be a credential reference, <store>:<name>.');
  return {
    executor,
    billing,
    model,
    credential,
    maxTokens: optionalCount(obj, 'maxTokens', 1, 1_000_000_000_000),
    maxAttempts: optionalCount(obj, 'maxAttempts', 1, 100),
    callTimeoutSeconds: optionalCount(obj, 'callTimeoutSeconds', 1, 86_400),
  };
}

export function parseConfigExecutorParams(raw: unknown): ConfigExecutorParams {
  const obj = asObject(raw);
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  return { ...inProject(obj), ...parseExecutorChoice(obj), planningModel: modelName(obj, 'planningModel'), lighterWork: optionalFlag(obj, 'lighterWork'), strongerWork: optionalFlag(obj, 'strongerWork'), requester };
}

// The most directories the machine lists for the wall to show, and the longest path.
export const MAX_WALL_DIRECTORIES = 64;
const MAX_PATH_CHARS = 4096;

// The machine's request takes no parameter: any object, and its absence, is a read.
// The note for an owner who chooses Claude Code on a subscription (decision D9): said by `vigivela doctor` and by
// `vigivela setup`, in the same words.
export const USAGE_CREDITS_NOTE = "If the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when.";
export const USAGE_CREDITS_REMEDY = 'Turn the credits off, or give them a monthly limit, at claude.ai.';

// What `login.show` answers: where Vigivela's own login of Claude Code is kept, and whether that place may be used
// (the check of src/executor/claude-login.ts), so that `vigivela setup` can sign in. `dir` and `program` are null
// where the place is refused or the program is not found. `present` is whether the login file exists there; the
// file is looked for, never opened.
export interface LoginShowResult {
  schemaVersion: 1;
  ok: boolean;
  dir: string | null;
  reason: string | null;
  present: boolean;
  program: string | null;
  // Whether the wall is one in which Vigivela's own login is used (bubblewrap or sandbox runtime).
  walled: boolean;
}

export function parseMachineShowParams(raw: unknown): Record<string, never> {
  asObject(raw);
  return {};
}

// The page's switch sets the language, and nothing else of the machine: any other part is refused, and not left out in silence.
export function parsePageMachineChange(raw: unknown): { language: string } {
  const obj = asObject(raw);
  const other = Object.keys(obj).find((key) => key !== 'language');
  if (other !== undefined) throw invalid(`The page does not change "${other}" of the machine.`);
  return { language: languageOf(str(obj, 'language')) };
}

// A decision made on the page names its project by ID. What the owner's own terminal did (`pushed`) is told by the command alone.
export function parsePageDecision(raw: unknown): Record<string, unknown> {
  const obj = asObject(raw);
  clientId(obj, 'projectId');
  if (obj.pushed !== undefined) throw invalid('The page does not tell of a push.');
  return obj;
}

// A language as its tag (BCP 47), such as zh-TW, or "none".
function languageOf(given: string): string {
  if (given === 'none') return given;
  try {
    const [tag] = Intl.getCanonicalLocales(given);
    // A tag nobody has a name for ("klingon") is a word, and the agents would be told it as one.
    if (tag !== undefined && tag.length <= 35 && languageName(tag) !== tag) return tag;
  } catch {
    // Said below.
  }
  throw invalid(`"${given.slice(0, 40)}" is no language by its tag. Give one such as zh-TW, ja or de, or "none".`);
}

export function parseMachineChangeParams(raw: unknown): MachineChangeParams {
  const obj = asObject(raw);
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  const defaultExecutor = obj.defaultExecutor === undefined || obj.defaultExecutor === null ? null : parseExecutorChoice(asObject(obj.defaultExecutor));
  let wallRead: string[] | null = null;
  if (obj.wallRead !== undefined && obj.wallRead !== null) {
    const list = obj.wallRead;
    if (!Array.isArray(list) || list.length > MAX_WALL_DIRECTORIES) throw invalid(`"wallRead" must be a list of at most ${MAX_WALL_DIRECTORIES} absolute directories.`);
    wallRead = list.map((entry) => {
      if (typeof entry !== 'string' || !entry.startsWith('/') || entry.length > MAX_PATH_CHARS || entry.includes('\0')) throw invalid('Each of "wallRead" must be an absolute path.');
      // The list is passed on as a list of paths separated like PATH: a path with the separator in it would be two.
      if (entry.includes(':')) throw invalid(`"wallRead" lists directories one by one; "${entry}" has a ":" in it, which a list of paths like PATH cannot hold.`);
      return entry;
    });
  }
  const notify = optionalStr(obj, 'notify');
  if (notify !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(notify)) {
    throw invalid('"notify" is the <name> of your program vigivela-notify-<name>: 1-64 lower-case letters, digits and "-", beginning with a letter or digit. "none" takes it away.');
  }
  const dashboard = obj.dashboard ?? null;
  // Below 1024 a port belongs to the system's administrator, and the service runs as its owner.
  if (dashboard !== null && !(typeof dashboard === 'number' && Number.isInteger(dashboard) && (dashboard === 0 || (dashboard >= 1024 && dashboard <= 65535)))) {
    throw invalid('"dashboard" is the port of the page, a whole number from 1024 to 65535, or 0 to turn the page off.');
  }
  const said = optionalStr(obj, 'language');
  const language = said === null ? null : languageOf(said);
  if (defaultExecutor === null && wallRead === null && notify === null && dashboard === null && language === null) {
    throw invalid('Nothing to change: give "defaultExecutor", "wallRead", "notify", "dashboard" or "language" (a part that is left out is kept as it was).');
  }
  return { defaultExecutor, wallRead, notify, dashboard, language, requester };
}

// The CLI wrote a key into the machine's key file (`setup`): it tells the service the reference and whether a key was
// replaced, so that the act is an entry of the journal. The key itself never crosses the socket.
export interface MachineKeyParams {
  reference: string;
  replaced: boolean;
  requester: string | null;
}

export function parseMachineKeyParams(raw: unknown): MachineKeyParams {
  const obj = asObject(raw);
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  // What is sent is checked, never repeated: a value pasted in place of the reference stays out of the refusal.
  const reference = obj.reference;
  if (typeof reference !== 'string' || !/^machine:[A-Za-z0-9._-]{1,128}$/.test(reference)) throw invalid('"reference" must be the reference of a key of the machine\'s key file, machine:<NAME>.');
  if (typeof obj.replaced !== 'boolean') throw invalid('"replaced" must be true or false.');
  return { reference, replaced: obj.replaced, requester };
}

// The five requests of the exchange of Vigivela's own login (src/service/login.ts). The reservation is the ID login.prepare gave.
export type LoginAgent = 'claude-code' | 'codex-cli';
export interface LoginRequesterParams {
  agent?: LoginAgent;
  requester: string | null;
}
export interface LoginReservationParams {
  agent?: LoginAgent;
  reservation: string;
}
export interface LoginReplaceParams extends LoginReservationParams, LoginRequesterParams {
  payer: string;
}

// Why a command gives its sign-in up, as login.cancel may say (an optional, additive param; the audit trail keeps it).
export const LOGIN_ENDINGS = ['broken_off', 'sign_in_failed', 'check_failed', 'declined', 'replace_failed', 'no_program'] as const;
export type LoginEnding = (typeof LOGIN_ENDINGS)[number];
export interface LoginCancelParams extends LoginReservationParams {
  ending?: LoginEnding;
}

function loginRequester(obj: Record<string, unknown>): string | null {
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  return requester;
}

function loginAgent(obj: Record<string, unknown>): { agent?: LoginAgent } {
  const agent = obj.agent;
  if (agent === undefined) return {};
  if (agent !== 'claude-code' && agent !== 'codex-cli') throw invalid('"agent" must be claude-code or codex-cli.');
  return { agent };
}

export function parseLoginShowParams(raw: unknown): { agent?: LoginAgent } {
  return loginAgent(asObject(raw));
}

export function parseLoginPrepareParams(raw: unknown): LoginRequesterParams {
  const obj = asObject(raw);
  return { ...loginAgent(obj), requester: loginRequester(obj) };
}

export function parseLoginReservationParams(raw: unknown): LoginReservationParams {
  const obj = asObject(raw);
  const reservation = str(obj, 'reservation');
  if (!/^[A-Za-z0-9_]{1,64}$/.test(reservation)) throw invalid('"reservation" is the ID login.prepare gave.');
  return { ...loginAgent(obj), reservation };
}

export function parseLoginCancelParams(raw: unknown): LoginCancelParams {
  const obj = asObject(raw);
  const base = parseLoginReservationParams(raw);
  if (obj.ending === undefined) return base;
  if (typeof obj.ending !== 'string' || !(LOGIN_ENDINGS as readonly string[]).includes(obj.ending)) throw invalid(`"ending" must be one of ${LOGIN_ENDINGS.join(', ')}.`);
  return { ...base, ending: obj.ending as LoginEnding };
}

export function parseLoginReplaceParams(raw: unknown): LoginReplaceParams {
  const obj = asObject(raw);
  const payer = str(obj, 'payer');
  if (payer === '' || payer.length > 256) throw invalid('"payer" is the payer the check found.');
  return { ...parseLoginReservationParams(raw), payer, requester: loginRequester(obj) };
}

export function parseTryoutRunParams(raw: unknown): TryoutRunParams {
  const obj = asObject(raw);
  const requester = optionalStr(obj, 'requester');
  if (requester !== null && (requester === '' || requester.length > 256)) throw invalid('"requester" must be 1-256 characters.');
  if (obj.defaultExecutor === undefined || obj.defaultExecutor === null) throw invalid('"defaultExecutor" is the choice to try out, as the machine\'s change takes it.');
  const choice = parseExecutorChoice(asObject(obj.defaultExecutor));
  if (choice.executor === 'none') throw invalid('Nothing to try out: "none" takes the default away.');
  if (obj.saveAsDefault !== undefined && typeof obj.saveAsDefault !== 'boolean') throw invalid('"saveAsDefault" must be true or false.');
  return { defaultExecutor: choice, saveAsDefault: obj.saveAsDefault === true, requester };
}

const OBSERVATION_KINDS = new Set(['missed_defect', 'false_rejection', 'impact_measurement']);

export function parseObserveParams(raw: unknown): ObserveParams {
  const obj = asObject(raw);
  const kind = str(obj, 'kind');
  if (!OBSERVATION_KINDS.has(kind)) throw invalid('"kind" must be missed_defect, false_rejection or impact_measurement.');
  const note = str(obj, 'note');
  if (note.trim() === '') throw invalid('The note is empty.');
  const requester = optionalStr(obj, 'requester');
  return {
    cwd: absPath(obj, 'cwd'),
    orderId: clientId(obj, 'orderId'),
    kind: kind as ObserveParams['kind'],
    reviewId: optionalStr(obj, 'reviewId'),
    criterionId: optionalStr(obj, 'criterionId'),
    value: optionalStr(obj, 'value'),
    note,
    requestId: clientId(obj, 'requestId'),
    requester: requester === '' ? null : requester,
  };
}

// What the client says of itself (the line's `caller`): the OS user name and ID it runs as, its program and version, its
// process, whether its standard input is a terminal, and whether it runs in an SSH session (whether SSH_CONNECTION is
// set, never the address). A command started in the session of a coding agent names the agent and its session; the plugin
// adds its conversation. Every field is as the client reported it:
// nothing here is proven. `interface` is the label the request came with (the line's `interface`), put beside the rest.
export interface ReportedCaller {
  interface: string | null;
  user: string | null;
  uid: number | null;
  program: string;
  version: string | null;
  pid: number | null;
  terminal: boolean | null;
  ssh: boolean | null;
  agent?: string;
  session?: string;
  conversation?: string;
}

export const CALLER_WORD = /^[A-Za-z0-9_.:@+-]{1,128}$/;

function callerField<T>(obj: Record<string, unknown>, key: string, check: (v: unknown) => v is T, what: string): T | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (!check(value)) throw invalid(`The caller record's "${key}" must be ${what}.`);
  return value;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 4_294_967_295;
const isFlag = (v: unknown): v is boolean => typeof v === 'boolean';
const isWord = (v: unknown): v is string => typeof v === 'string' && CALLER_WORD.test(v);
const isName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 256 && !/[\u0000-\u001f\u007f]/.test(v);

// The caller record of a request's line, as its JSON text (in protocol 1 it was a header), validated where it enters.
// Null where the request sent none. A record that is not JSON, is longer than MAX_CALLER_BYTES or holds a field of the
// wrong kind is refused; a field it does not know is left out.
export function parseCallerHeader(raw: string | null, label: string | null): ReportedCaller | null {
  if (raw === null) return null;
  if (Buffer.byteLength(raw, 'utf8') > MAX_CALLER_BYTES) throw invalid(`The caller record is longer than ${MAX_CALLER_BYTES} bytes.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid('The caller record is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalid('The caller record must be a JSON object.');
  const obj = parsed as Record<string, unknown>;
  const program = callerField(obj, 'program', isWord, 'the name of a program');
  const agent = callerField(obj, 'agent', isWord, 'the name of a coding agent');
  const session = callerField(obj, 'session', isWord, 'an ID');
  const conversation = callerField(obj, 'conversation', isWord, 'an ID');
  return {
    interface: label !== null && isWord(label) ? label : null,
    user: callerField(obj, 'user', isName, 'a user name of 1-256 characters'),
    uid: callerField(obj, 'uid', isCount, 'a user ID'),
    program: program ?? 'unknown',
    version: callerField(obj, 'version', isWord, 'a version'),
    pid: callerField(obj, 'pid', isCount, 'a process ID'),
    terminal: callerField(obj, 'terminal', isFlag, 'true or false'),
    ssh: callerField(obj, 'ssh', isFlag, 'true or false'),
    ...(agent !== null ? { agent } : {}),
    ...(session !== null ? { session } : {}),
    ...(conversation !== null ? { conversation } : {}),
  };
}

// Show the journal: every entry, or those of a project (its ID or its root path), of an order, or since a time (an
// ISO-8601 instant). Reading needs no token.
export interface JournalParams {
  project: string | null;
  order: string | null;
  since: string | null;
}

export function parseJournalParams(raw: unknown): JournalParams {
  const obj = asObject(raw);
  const project = optionalStr(obj, 'project');
  if (project !== null && !(isClientIdShape(project) || (project.startsWith('/') && project.length <= 4096 && !project.includes('\0')))) {
    throw invalid('"project" must be a project ID or the absolute path of a project root.');
  }
  const order = optionalStr(obj, 'order');
  if (order !== null && !isClientIdShape(order)) throw invalid('"order" must be the ID of an order.');
  const since = optionalStr(obj, 'since');
  let instant: string | null = null;
  if (since !== null) {
    const time = Date.parse(since);
    if (!/^\d{4}-\d\d-\d\d/.test(since) || !Number.isFinite(time)) throw invalid('"since" must be a time in ISO 8601, such as 2026-12-21T09:00:00Z.');
    instant = new Date(time).toISOString();
  }
  return { project, order, since: instant };
}
