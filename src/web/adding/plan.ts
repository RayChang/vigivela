// What the page that adds a project proposes for a folder, what its owner changed of that, and what is sent. It proposes
// what `vigivela init` proposes (src/cli/where.ts, src/cli/setup.ts).
import type { HostingService, InitOffer, MachineConnection, ProgramFound, RequestProgram } from '../../core/contracts.ts';
import { guessedService } from '../../core/hosting.ts';
import type { AddingLook } from '../../core/page-views.ts';
import { AGENTS } from '../words.ts';

// What the owner changed. Null and empty: as proposed.
export interface Picked {
  // Documents found that are left out, and others named.
  left: readonly string[];
  added: readonly string[];
  way: string | null;
  service: HostingService | null;
  program: RequestProgram | null;
  page: string | null;
  // An executor, or 'none'.
  agent: string | null;
  alone: boolean | null;
  checks: boolean | null;
}

export const NOTHING_PICKED: Picked = { left: [], added: [], way: null, service: null, program: null, page: null, agent: null, alone: null, checks: null };

export type Way =
  | { key: string; kind: 'request'; remote: InitOffer['remotes'][number] }
  | { key: string; kind: 'branch' | 'directory' | 'make' };

export interface Agent {
  connection: MachineConnection;
  chosen: boolean;
  selectable: boolean;
  // What puts it right, in a terminal.
  command: string | null;
}

export interface Document {
  path: string;
  // The name of a skill; null for any other.
  skill: string | null;
  on: boolean;
  // Found since the owner last said which are read.
  fresh?: true;
}

export interface Plan {
  ways: Way[];
  // Null where nothing can be chosen: what is on record stays.
  way: Way | null;
  mainLine: string | null;
  // The branches to choose it from; none where results have no branch of their own.
  branches: readonly string[];
  // The service of a request's remote, and whether it had to be asked for.
  service: HostingService | null;
  asksService: string | null;
  // Where the remote is at GitHub or GitLab: what was found of the program there, and what makes the requests.
  program: { found: ProgramFound; used: RequestProgram } | null;
  // Where there is no remote at all: both programs, only to be told of.
  programsToKnow: ProgramFound[];
  // Null where results have no branch of their own: there is nothing to look at beside the folder.
  page: string | null;
  // The commands found that could start it.
  pages: readonly string[];
  documents: Document[];
  agents: Agent[];
  agent: Agent | null;
  // Null where the question is not put.
  alone: boolean | null;
  checks: boolean;
}

export function waysOf(offer: InitOffer): Way[] {
  const { status } = offer.repository;
  const directory: Way = { key: 'directory', kind: 'directory' };
  if (status === 'unusable') return [];
  if (status !== 'ok') return [{ key: 'make', kind: 'make' }, directory];
  return [...offer.remotes.map((remote): Way => ({ key: `request:${remote.name}`, kind: 'request', remote })), { key: 'branch', kind: 'branch' }, directory];
}

// Where the service is not known and was not said: what was chosen before for that remote, else a guess by the host's name.
function serviceFor(offer: InitOffer, remote: InitOffer['remotes'][number], picked: HostingService | null): HostingService {
  if (remote.service !== null) return remote.service;
  const former = offer.delivery?.way === 'request' && offer.delivery.remote.name === remote.name && offer.delivery.remote.host === remote.host ? offer.delivery.remote.service : null;
  return picked ?? former ?? guessedService(remote.host ?? '');
}

function agentsOf(look: AddingLook, picked: string | null): { agents: Agent[]; agent: Agent | null } {
  const def = look.machineDefault;
  const known = look.connections.filter((c) => Object.hasOwn(AGENTS, c.executor));
  // The model API needs the place of a key, which is named in a terminal: it can be chosen here as the machine's default only.
  const usable = (c: MachineConnection): boolean => (c.executor === 'model-api' ? def?.executor === 'model-api' : c.status === 'ready' && c.billingSource !== null);
  const listed = known.filter((c) => c.executor !== 'model-api' || usable(c));
  const proposed = listed.find((c) => def?.executor === c.executor && usable(c)) ?? listed.find((c) => usable(c) && c.billingSource?.startsWith('subscription:'));
  const chosen = picked === 'none' ? undefined : (listed.find((c) => c.executor === picked && usable(c)) ?? proposed);
  const agents = listed.map((connection): Agent => {
    const selectable = usable(connection);
    const command = selectable || connection.status === 'unavailable' ? null : connection.status === 'login_required' && connection.executor === 'claude-code' && def !== null ? 'vigivela login' : 'vigivela setup';
    return { connection, selectable, command, chosen: connection === chosen };
  });
  return { agents, agent: agents.find((a) => a.chosen) ?? null };
}

export function planOf(look: AddingLook, picked: Picked): Plan {
  const { preview } = look;
  const offer: InitOffer = preview.offer ?? { repository: { status: 'none' }, remotes: [], delivery: null, page: null, pageFound: null };
  const ways = waysOf(offer);
  const way = ways.find((w) => w.key === picked.way) ?? ways[0] ?? null;
  const service = way?.kind === 'request' ? serviceFor(offer, way.remote, picked.service) : null;
  const name = service === 'github' ? 'gh' : service === 'gitlab' ? 'glab' : null;
  const found = way?.kind === 'request' && name !== null ? offer.programs?.find((p) => p.remote === way.remote.name && p.name === name) : undefined;
  const chosen = picked.program === 'git' || picked.program === name ? picked.program : null;
  const used = found?.state === 'ready' ? (chosen ?? found.name) : 'git';
  const ownBranch = way !== null && way.kind !== 'directory';
  const agents = agentsOf(look, picked.agent);
  const sources = preview.toSave;
  return {
    ways,
    way,
    mainLine: offer.repository.status === 'ok' && way !== null && way.kind !== 'directory' ? offer.repository.mainLine : null,
    // Also where nothing can be chosen yet: another branch may be what puts that right.
    branches: way === null || way.kind === 'request' || way.kind === 'branch' ? look.branches : [],
    service,
    asksService: way?.kind === 'request' && way.remote.service === null ? (way.remote.host ?? way.remote.name) : null,
    program: found ? { found, used } : null,
    programsToKnow: offer.remotes.length === 0 ? (offer.programs?.filter((p) => p.remote === null) ?? []) : [],
    page: ownBranch ? (picked.page ?? offer.page ?? offer.pageFound ?? '') : null,
    pages: ownBranch ? (offer.pagesFound ?? []) : [],
    documents: [
      ...sources.contextSources.map((s) => ({ path: s.path, skill: null })),
      ...sources.skills.map((s) => ({ path: s.path, skill: s.name })),
    ].map((d) => ({ ...d, on: !picked.left.includes(d.path) })),
    ...agents,
    // Only where a wall is in force and results have a branch of their own.
    alone: look.rules !== null && look.wallInForce && ownBranch ? (picked.alone ?? true) : null,
    checks: look.wallInForce && (picked.checks ?? true),
  };
}

// Whether the main line that was chosen is what the page shows. The answer about it may not be there, or never come, while
// the one about the branch before stays in sight; and a branch that cannot be used leaves no way to choose.
export const isAnswered = (answer: AddingLook | null, mainLine: string | null, plan: Plan | null): boolean => answer !== null && (mainLine === null || plan?.way != null);

// The parameters of `project.init`, of the folder that was looked at.
export function initSent(look: AddingLook, plan: Plan, picked: Picked): Record<string, unknown> {
  const { way } = plan;
  const request = way?.kind === 'request' ? way : null;
  return {
    cwd: look.preview.root,
    path: '.',
    mode: 'accept',
    add: picked.added,
    exclude: plan.documents.filter((d) => !d.on).map((d) => d.path),
    deliver: way === null ? null : way.kind === 'make' ? 'branch' : way.kind,
    mainLine: way?.kind === 'request' || way?.kind === 'branch' ? plan.mainLine : null,
    remote: request?.remote.name ?? null,
    service: request ? plan.service : null,
    makeRepository: way?.kind === 'make',
    page: plan.page === null ? null : plan.page.trim() || 'none',
    // Plain git is named only where a program that is ready was turned down.
    with: plan.program === null || plan.program.found.state !== 'ready' ? null : plan.program.used,
  };
}

// The parameters of `config.executor`: the machine's default with what was set for it, else the choice alone.
export function executorSent(look: AddingLook, plan: Plan): Record<string, unknown> | null {
  const { agent } = plan;
  if (agent === null) return null;
  const { executor, billingSource } = agent.connection;
  const def = look.machineDefault;
  if (def?.executor !== executor) return { executor, billing: billingSource };
  return { executor, billing: def.billingSource, model: def.model, credential: def.credential, maxTokens: def.budget.maxTokens, maxAttempts: def.attemptsNamed === false ? null : def.budget.maxAttempts, callTimeoutSeconds: def.callTimeoutSeconds };
}

// The parameters of `policy.accept`; none where each order asks, as that is so without rules.
export const policySent = (look: AddingLook, plan: Plan): Record<string, unknown> | null => (plan.alone === true && look.rules ? { digest: look.rules.byItself.digest, basic: true } : null);

// A folder's own name, and the steps to it from the root of the machine.
export const folderName = (path: string): string => path.split('/').findLast((part) => part !== '') ?? path;

export function stepsTo(path: string): { name: string; path: string }[] {
  const parts = path.split('/').filter((part) => part !== '');
  return [{ name: '/', path: '/' }, ...parts.map((name, i) => ({ name, path: `/${parts.slice(0, i + 1).join('/')}` }))];
}

// A path as a terminal takes it, and the command that adds its folder.
export const quoted = (path: string): string => (/^[\w./:-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);
// The choice of `executorSent` in a terminal; what else the machine's default sets is asked for or left out there.
export const executorCommand = (path: string, { executor, billing, credential }: Record<string, unknown>): string =>
  `cd ${quoted(path)} && vigivela config executor ${executor}${typeof billing === 'string' ? ` --billing ${quoted(billing)}` : ''}${typeof credential === 'string' ? ` --credential ${quoted(credential)}` : ''}`;

export const initCommand = (path: string): string => `vigivela init ${quoted(path)}`;
