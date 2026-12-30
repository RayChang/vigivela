// What the page of a project's settings shows and sends: what is in force, what the owner changed of it, and the requests
// that make these changes and no other. The page that adds a project shows what `init` proposes; here nothing is proposed
// that the owner did not ask for, so that a page nobody touched has nothing to save.
import type { DeliveryChoice, ExecutorChoice, IdleSwitch, InitOffer, MachineConnection, MachineDefaultExecutor, RequestProgram } from '../../core/contracts.ts';
import { guessedService } from '../../core/hosting.ts';
import { billedBeyondPlan, idleSwitch, strongerBeyondPlan } from '../../executor/looks.ts';
import type { ProjectSettings } from '../../core/page-views.ts';
import { NOTHING_PICKED, waysOf, type Agent, type Document, type Picked, type Plan, type Way } from '../adding/plan.ts';
import { AGENTS } from '../words.ts';

// What the owner changed, beside what the page that adds a project has. Null and empty: as it is.
export interface Changed extends Picked {
  // The documents that were turned on or off, by their paths.
  docs: Readonly<Record<string, boolean>>;
  // Who pays now, agreed to in the place of the one the AI was chosen with.
  payer: string | null;
  // As they were typed.
  model: string | null;
  planningModel: string | null;
  attempts: string | null;
  minutes: string | null;
  // Turned on or off.
  lighterWork: boolean | null;
  strongerWork: boolean | null;
}

// What belongs to one AI, and to no other that is chosen in its place.
export const OF_ONE_AGENT = { payer: null, model: null, planningModel: null, lighterWork: null, strongerWork: null } as const;
export const NOTHING_CHANGED: Changed = { ...NOTHING_PICKED, docs: {}, ...OF_ONE_AGENT, attempts: null, minutes: null };

export const FIELDS = ['model', 'planningModel', 'attempts', 'minutes'] as const;
export type Field = (typeof FIELDS)[number];
export const SWITCHES = ['lighterWork', 'strongerWork'] as const;
export type Switch = (typeof SWITCHES)[number];
export const CHANGES = ['docs', 'results', 'mainLine', 'page', 'who', 'payer', ...FIELDS, ...SWITCHES, 'tokens', 'alone'] as const;
export type Change = (typeof CHANGES)[number];

export interface SettingsPlan extends Plan {
  documents: (Document & { was: boolean })[];
  // Those named by their paths.
  added: readonly string[];
  // Documents that were accepted and cannot be read any more, and those of them that go once the documents are saved.
  gone: string[];
  dropped: string[];
  // Where results go cannot be shown as it was chosen: that remote, that main line or the repository is not there any more,
  // or the remote leads to another place.
  lost: { what: 'remote' | 'moved' | 'line'; name: string } | { what: 'repository' } | null;
  // Results go where they went, and only what makes the requests there is another.
  sameRemote: boolean;
  // Results go elsewhere than to the remote they went to with a program or a token: open orders to it have neither any more.
  plainThere: boolean;
  // What makes the requests, also where nothing was found of the program.
  used: RequestProgram;
  // Where a token of the project's own is kept, and whether the service forgets the place with these changes.
  token: string | null;
  tokenDropped: string | null;
  // Who would pay for the AI in force now, where that is not who was agreed to.
  payerNow: string | null;
  // What is in the fields, and what is in force: another AI brings a model of its own.
  fields: Record<Field, string>;
  was: Record<Field, string>;
  // What is turned on; as in the fields, another AI brings its own, which is off.
  switches: Record<Switch, boolean>;
  // The limit of tokens that is kept, or set along with the AI.
  tokens: number | null;
  wrong: Field[];
  // The fields that name a model that can be billed beyond the plan, with what would pay, and the switch that can bring one in.
  beyondPlan: (Field | Switch)[];
  // The switches that are on and do nothing, with why.
  idle: Partial<Record<Switch, IdleSwitch>>;
  // No AI is chosen. One that is chosen and cannot be named here is not none.
  none: boolean;
  // The rules are a file of the project's own: whether it is what was accepted.
  rulesFile: { inForce: boolean } | null;
  // Vigivela may not deliver by itself for now, whatever the rules say: the AI that looks at results failed its trial.
  held: boolean;
  // In the order of the page. Empty: there is nothing to save.
  changes: Change[];
  // A main line has to be chosen first.
  needsLine: boolean;
}

const keyOf = (delivery: DeliveryChoice): string => (delivery.way === 'request' ? `request:${delivery.remote.name}` : delivery.way);
const usable = (c: MachineConnection, now: ExecutorChoice | null): boolean =>
  // The model API needs the place of a key, which is named in a terminal: the service takes from the page only the one set.
  c.executor === 'model-api' ? now?.executor === 'model-api' : c.status === 'ready' && c.billingSource !== null;

const MODEL = /^[A-Za-z0-9_.:[\]-]{1,100}$/;
const minutesOf = (seconds: number): string => String(Math.round((seconds / 60) * 100) / 100);

// What an AI is set to where the owner types nothing. The limits are those of the project's orders, whichever AI works
// them; its model and the place of its key are its own. The first AI of a project takes what the machine sets for it.
interface Set {
  model: string | null;
  planningModel: string | null;
  switches: Record<Switch, boolean>;
  credential: string | null;
  billingSource: string | null;
  limits: Pick<ExecutorChoice, 'budget' | 'attemptsNamed' | 'callTimeoutSeconds'> | null;
}
function setFor(name: string, now: ExecutorChoice | null, def: MachineDefaultExecutor | null): Set {
  const its = now?.executor === name ? now : def?.executor === name ? def : null;
  // The machine's default has no word on the planning, nor on the switches.
  const own = now?.executor === name ? now : null;
  return { model: its?.model ?? null, planningModel: own?.planningModel ?? null, switches: { lighterWork: own?.lighterWork === true, strongerWork: own?.strongerWork === true }, credential: its?.credential ?? null, billingSource: its?.billingSource ?? null, limits: now ?? its };
}
const said = (model: string | null, planningModel: string | null, limits: Set['limits']): Record<Field, string> => ({ model: model ?? '', planningModel: planningModel ?? '', attempts: limits && limits.attemptsNamed !== false ? String(limits.budget.maxAttempts) : '', minutes: limits ? minutesOf(limits.callTimeoutSeconds) : '' });

export function settingsPlan(settings: ProjectSettings, changed: Changed, line: string | null): SettingsPlan {
  const { look, delivery: now, executor, policy } = settings;
  const { preview } = look;
  const offer: InitOffer = preview.offer ?? { repository: { status: 'none' }, remotes: [], delivery: null, page: null, pageFound: null };
  const { repository } = offer;
  const changes = new Set<Change>();

  // --- Documents
  const [saved, leftOut] = [preview.saved, preview.saved?.leftOut ?? []];
  const accepted = new Set([...(saved?.contextSources ?? []), ...(saved?.skills ?? [])].map((s) => s.path));
  const listed = (set: typeof preview.toSave): { path: string; skill: string | null }[] => [...set.contextSources.map((s) => ({ path: s.path, skill: null })), ...set.skills.map((s) => ({ path: s.path, skill: s.name }))];
  const documents = [...listed(preview.toSave), ...listed(preview.discovered).filter((d) => leftOut.includes(d.path))].map((d) => {
    const was = accepted.has(d.path);
    return { ...d, was, on: changed.docs[d.path] ?? was, ...(was || leftOut.includes(d.path) ? {} : { fresh: true as const }) };
  });
  if (changed.added.length > 0 || documents.some((d) => d.on !== d.was)) changes.add('docs');

  // --- Results
  const ways = waysOf(offer);
  const byName = ways.find((w) => w.key === keyOf(now));
  // The service keeps a program and a token for the very place they were chosen for, so another one is another choice.
  const moved = now.way === 'request' && byName?.kind === 'request' && (byName.remote.host !== now.remote.host || byName.remote.path !== now.remote.path || (byName.remote.web !== undefined && byName.remote.web !== now.remote.web));
  const wayNow = moved ? undefined : byName;
  const way: Way | null = ways.find((w) => w.key === changed.way) ?? wayNow ?? null;
  const request = way?.kind === 'request' ? way : null;
  const former = now.way === 'request' && way !== null && way === wayNow ? now : null;
  const service = request ? (changed.service ?? former?.remote.service ?? request.remote.service ?? guessedService(request.remote.host ?? '')) : null;
  const name = service === 'github' ? 'gh' : service === 'gitlab' ? 'glab' : null;
  const found = request && name !== null ? offer.programs?.find((p) => p.remote === request.remote.name && p.name === name) : undefined;
  const picked = changed.program === 'git' || (changed.program !== null && changed.program === name) ? changed.program : null;
  const used = picked ?? (former && former.remote.service === service ? former.with : found?.state === 'ready' ? found.name : 'git');
  if (way !== null && (way !== wayNow || (former !== null && (former.remote.service !== service || former.with !== used)))) changes.add('results');

  const nowLine = now.way === 'directory' ? null : now.mainLine;
  const offered = repository.status === 'ok' ? repository.mainLine : null;
  const hasLine = way?.kind === 'request' || way?.kind === 'branch';
  // Where the one in force is gone the service names another. It is the owner's to choose.
  const mainLine = !hasLine || (line === null && nowLine !== null && offered !== nowLine) ? null : offered;
  if (mainLine !== null && mainLine !== nowLine) changes.add('mainLine');
  const lost: SettingsPlan['lost'] =
    changed.way !== null || repository.status === 'unusable' || now.way === 'directory'
      ? null
      : repository.status !== 'ok'
        ? { what: 'repository' }
        : way === null && now.way === 'request'
          ? { what: moved ? 'moved' : 'remote', name: now.remote.name }
          : mainLine === null
            ? { what: 'line', name: now.mainLine }
            : null;

  // --- The project's page
  const ownBranch = way === null ? now.way !== 'directory' : way.kind !== 'directory';
  // Nobody was asked while results went into the folder: what was found is proposed together with the new way.
  const page = ownBranch ? (changed.page ?? offer.page ?? (now.way === 'directory' ? offer.pageFound : null) ?? '') : null;
  if (page !== null && page.trim() !== (offer.page ?? '')) changes.add('page');

  // --- Who does the work
  const def = look.machineDefault;
  const nowAgent = executor?.executor ?? 'none';
  const chosen = changed.agent ?? nowAgent;
  const agents = look.connections
    .filter((c) => Object.hasOwn(AGENTS, c.executor) && (c.executor !== 'model-api' || usable(c, executor)))
    .map((connection): Agent => {
      const selectable = usable(connection, executor);
      const command = connection.status === 'ready' || connection.status === 'unavailable' || connection.executor === 'model-api' ? null : connection.status === 'login_required' && connection.executor === 'claude-code' && def !== null ? 'vigivela login' : 'vigivela setup';
      return { connection, selectable, command, chosen: connection.executor === chosen };
    });
  const agent = agents.find((a) => a.chosen) ?? null;
  if (chosen !== nowAgent) changes.add('who');
  const paying = agent?.connection.status === 'ready' ? agent.connection.billingSource : null;
  const payerNow = executor !== null && chosen === nowAgent && paying !== null && paying !== executor.billingSource ? paying : null;
  if (payerNow !== null && changed.payer === payerNow) changes.add('payer');
  const set = setFor(chosen, executor, def);
  const [was, proposed] = [said(executor?.model ?? null, executor?.planningModel ?? null, executor), said(set.model, set.planningModel, set.limits)];
  const fields = Object.fromEntries(FIELDS.map((field) => [field, changed[field] ?? proposed[field]])) as Record<Field, string>;
  const others = FIELDS.filter((field) => agent !== null && fields[field].trim() !== was[field]);
  for (const field of others) changes.add(field);
  const switches = Object.fromEntries(SWITCHES.map((name) => [name, changed[name] ?? set.switches[name]])) as Record<Switch, boolean>;
  for (const name of SWITCHES) if (agent !== null && switches[name] !== (executor?.[name] === true)) changes.add(name);
  // It is not typed here, and comes with the first AI where the machine sets one for it.
  const tokens = agent === null ? null : (set.limits?.budget.maxTokens ?? null);
  if (agent !== null && tokens !== (executor?.budget.maxTokens ?? null)) changes.add('tokens');
  const wrong = others.filter((field) => {
    const text = fields[field].trim();
    if (text === '') return false;
    if (field === 'model' || field === 'planningModel') return !MODEL.test(text);
    const n = Number(text);
    return field === 'attempts' ? !Number.isInteger(n) || n < 1 || n > 100 : !(Math.round(n * 60) >= 1 && n <= 1440);
  });

  const billing = payerNow !== null && changed.payer === payerNow ? payerNow : (executor?.executor === chosen ? executor.billingSource : paying);
  const beyondPlan: (Field | Switch)[] = agent === null ? [] : (['model', 'planningModel'] as const).filter((field) => billedBeyondPlan(chosen, billing, [fields[field].trim()]));
  if (agent !== null && switches.strongerWork && strongerBeyondPlan(chosen, billing, fields.model.trim() || null)) beyondPlan.push('strongerWork');
  const idle: SettingsPlan['idle'] = {};
  for (const name of SWITCHES) {
    const why = agent !== null && switches[name] ? idleSwitch(name === 'lighterWork' ? 'lighter' : 'stronger', chosen, fields.model.trim() || null, fields.planningModel.trim() || null) : null;
    if (why !== null) idle[name] = why;
  }

  // --- How much on its own
  const nowAlone = policy.accepted?.rules.deliversByItself === true;
  const alone = look.rules !== null && look.wallInForce && ownBranch ? (changed.alone ?? nowAlone) : null;
  if (alone !== null && alone !== nowAlone) changes.add('alone');

  const gone = [...accepted].filter((path) => !documents.some((d) => d.path === path));
  const token = former?.remote.service === service ? (former?.credential ?? null) : null;
  return {
    documents,
    added: changed.added,
    gone,
    dropped: changes.has('docs') ? gone : [],
    ways,
    way,
    lost,
    sameRemote: former !== null,
    plainThere: now.way === 'request' && former === null && changes.has('results') && (now.with !== 'git' || now.credential !== null),
    mainLine,
    branches: way === null || hasLine ? look.branches : [],
    service,
    asksService: request && request.remote.service === null ? (request.remote.host ?? request.remote.name) : null,
    program: found ? { found, used } : null,
    used,
    token,
    tokenDropped: now.way === 'request' && token === null && changes.has('results') ? now.credential : null,
    // Where there is no remote neither is needed, which the page that adds a project has said.
    programsToKnow: [],
    page,
    pages: ownBranch ? (offer.pagesFound ?? []) : [],
    agents,
    agent,
    payerNow,
    fields,
    was,
    switches,
    tokens,
    wrong,
    beyondPlan,
    idle,
    none: chosen === 'none',
    alone,
    rulesFile: policy.file.status === 'missing' ? null : { inForce: policy.accepted?.source === 'file' && policy.upToDate },
    held: (policy.holds?.length ?? 0) > 0,
    checks: false,
    changes: CHANGES.filter((change) => changes.has(change)),
    needsLine: hasLine && mainLine === null && changes.has('results'),
  };
}

// The changes without those that were taken back: what says the same as is in force is no choice of the owner's, and would
// put back what a command changes meanwhile.
export function settled(settings: ProjectSettings, changed: Changed): Changed {
  const plan = settingsPlan(settings, { ...changed, service: null, program: null, model: null, planningModel: null, attempts: null, minutes: null, lighterWork: null, strongerWork: null }, null);
  const { delivery: now, executor, policy } = settings;
  const was = new Map(plan.documents.map((d) => [d.path, d.was]));
  const page = settings.look.preview.offer?.page ?? null;
  const same = <T>(value: T | null, is: T | null): T | null => (value === is ? null : value);
  const service = same(changed.service, plan.service);
  return {
    ...changed,
    docs: Object.fromEntries(Object.entries(changed.docs).filter(([path, on]) => on !== was.get(path))),
    way: plan.sameRemote || now.way !== 'request' ? same(changed.way, keyOf(now)) : changed.way,
    service,
    // What is proposed as the program follows from the service.
    program: service === null ? same(changed.program, plan.used) : changed.program,
    // With results in the folder nobody was asked, and what was found is proposed.
    page: now.way === 'directory' && page === null ? changed.page : same(changed.page, page ?? ''),
    agent: same(changed.agent, executor?.executor ?? 'none'),
    payer: changed.payer === plan.payerNow ? changed.payer : null,
    ...Object.fromEntries(FIELDS.map((field) => [field, same(changed[field], plan.fields[field])])),
    ...Object.fromEntries(SWITCHES.map((name) => [name, same(changed[name], plan.switches[name])])),
    alone: same(changed.alone, policy.accepted?.rules.deliversByItself === true),
  };
}

// The parameters of `project.init` for what is changed of the documents, the results and the page; null for none of them.
function initSent(settings: ProjectSettings, plan: SettingsPlan, changed: Changed): Record<string, unknown> | null {
  const has = (change: Change): boolean => plan.changes.includes(change);
  const [docs, results, page] = [has('docs'), has('results') || has('mainLine'), has('page')];
  if (!docs && !results && !page) return null;
  const { look, delivery: now } = settings;
  const leftOut = look.preview.saved?.leftOut ?? [];
  const { way } = plan;
  const request = results && way?.kind === 'request' ? way : null;
  // What the service keeps by itself is not named: a program that is named is tried first, and refused where it is not ready.
  const same = now.way === 'request' && plan.sameRemote && now.remote.service === plan.service;
  return {
    cwd: look.preview.root,
    path: '.',
    mode: 'accept',
    add: docs ? [...changed.added, ...plan.documents.filter((d) => d.on && leftOut.includes(d.path)).map((d) => d.path)] : [],
    exclude: docs ? plan.documents.filter((d) => !d.on && !leftOut.includes(d.path)).map((d) => d.path) : [],
    keepSources: !docs,
    deliver: !results || way === null ? null : way.kind === 'make' ? 'branch' : way.kind,
    mainLine: results ? plan.mainLine : null,
    remote: request?.remote.name ?? null,
    service: request ? plan.service : null,
    makeRepository: results && way?.kind === 'make',
    page: page ? (plan.page ?? '').trim() || 'none' : null,
    with: request === null || plan.used === (same ? now.with : 'git') ? null : plan.used,
  };
}

// The parameters of `config.executor`; null where nothing of the AI is changed. What it is set to beside the fields of the
// page goes along: the place of its key, and the limit of tokens.
function executorSent(settings: ProjectSettings, plan: SettingsPlan, changed: Changed): Record<string, unknown> | null {
  if (!plan.changes.some((change) => change === 'who' || change === 'payer' || ([...FIELDS, ...SWITCHES] as readonly string[]).includes(change))) return null;
  if (plan.agent === null) return { executor: 'none' };
  const { connection } = plan.agent;
  const now = settings.executor;
  const set = setFor(connection.executor, now, settings.look.machineDefault);
  const { fields } = plan;
  // What was not typed is sent as it is kept, and not as it is written in the field.
  const numberOf = (field: Field, times: number, kept: number | null): number | null => (changed[field] === null ? kept : fields[field].trim() === '' ? null : Math.round(Number(fields[field]) * times));
  return {
    executor: connection.executor,
    // Who pays is another only where the owner agreed to that one. Else the service compares, and refuses.
    billing: now?.executor === connection.executor && !plan.changes.includes('payer') ? now.billingSource : (connection.billingSource ?? set.billingSource),
    credential: set.credential,
    model: fields.model.trim() || null,
    ...(fields.planningModel.trim() ? { planningModel: fields.planningModel.trim() } : {}),
    ...Object.fromEntries(SWITCHES.filter((name) => plan.switches[name]).map((name) => [name, true])),
    maxTokens: plan.tokens,
    maxAttempts: numberOf('attempts', 1, set.limits && set.limits.attemptsNamed !== false ? set.limits.budget.maxAttempts : null),
    callTimeoutSeconds: numberOf('minutes', 60, set.limits?.callTimeoutSeconds ?? null),
  };
}

export type Part = { method: 'project.init' | 'config.executor' | 'policy.accept'; changes: Change[]; params: Record<string, unknown> };

// What is sent, in this order: which rules can be accepted follows from where results go.
export function partsOf(settings: ProjectSettings, plan: SettingsPlan, changed: Changed): Part[] {
  const { projectId } = settings.policy;
  const of = (...some: Change[]): Change[] => plan.changes.filter((change) => some.includes(change));
  const init = initSent(settings, plan, changed);
  const executor = executorSent(settings, plan, changed);
  const { rules } = settings.look;
  return [
    ...(init ? [{ method: 'project.init' as const, changes: of('docs', 'results', 'mainLine', 'page'), params: init }] : []),
    ...(executor ? [{ method: 'config.executor' as const, changes: of('who', 'payer', ...FIELDS, ...SWITCHES, 'tokens'), params: { projectId, ...executor } }] : []),
    ...(rules && plan.changes.includes('alone') ? [{ method: 'policy.accept' as const, changes: of('alone'), params: { projectId, digest: (plan.alone ? rules.byItself : rules.asking).digest, basic: true } }] : []),
  ];
}
