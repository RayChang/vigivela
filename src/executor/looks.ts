// Which model looks at a result a second time: the same agent, one tier above
// the model that did the work, else the same model with more effort, else the
// same again, and never a weaker one. The tables of models and their efforts are
// from the agents' own documents (read 2026-12-23).
import { WORK_EFFORTS, type IdleSwitch, type UsageEntry, type WorkEffort } from '../core/contracts.ts';

// named: the owner named it (acceptance.secondLookModel).
export type LookStep = 'named' | 'above' | 'more_effort' | 'same';

export interface LookChoice {
  // What the agent is asked for; null is its own default.
  model: string | null;
  effort: string | null;
  step: LookStep;
}

// What the adapters are told of the work and of the owner's wish.
export interface LookWish {
  // The models the work's calls reported; empty where none did.
  work: readonly string[];
  named: string | null;
  // The effort each attempt at the work was asked with, and the models it reported; none where it reported none.
  asked?: readonly { models: readonly string[]; effort: string }[];
}

// The models of one agent as far as a look has to tell them apart.
export interface ModelTable {
  // Where a model stands among the agent's, 0 the weakest; null where the table does not know it.
  tier(model: string): number | null;
  // The effort after the one the model works with by itself; null where it has none.
  moreEffort(model: string): string | null;
  // The one it works with by itself; null where it is not known.
  standard(model: string): string | null;
  // The levels of effort it has, lowest first.
  levels(model: string): readonly string[];
  // The model of a tier, as the agent is asked for it; null where there is none, or where it is not taken without the owner's word.
  at(tier: number): string | null;
}

const strongest = (models: readonly string[], table: ModelTable): string | null =>
  models.reduce<string | null>((best, model) => ((table.tier(model) ?? -1) > (best === null ? -1 : (table.tier(best) ?? -1)) ? model : best), null);

// What the work's own model is asked at when it looks: one level above the highest effort it worked with in the order, never
// less than it would be asked anyway, and at most the last. So after work at the last it looks as hard as it worked, no
// harder. Null where nothing tells what it worked at, or it has no level. `asItIs`: asked with no effort named it looks no less hard
// than it worked either.
function keptUp(work: string, table: ModelTable, asked: LookWish['asked']): { effort: string; step: LookStep; asItIs: boolean } | null {
  const rank = (effort: string): number => ALL_EFFORTS.indexOf(effort);
  const high = Math.max(-1, ...(asked ?? []).filter((a) => a.models.length === 0 || a.models.includes(work)).map((a) => rank(a.effort)));
  if (high < 0) return null;
  const levels = table.levels(work).filter((level) => rank(level) >= 0).sort((a, b) => rank(a) - rank(b));
  const above = levels.find((level) => rank(level) > high) ?? levels.at(-1);
  if (above === undefined) return null;
  const standard = table.standard(work);
  const own = standard === null ? -1 : BEYOND_MAX.includes(standard) ? ALL_EFFORTS.length : rank(standard);
  // Nothing is above a standard at the top, which is itself more than a level it would be raised to.
  const anyway = table.moreEffort(work) ?? (own >= rank('max') ? (levels.at(-1) ?? null) : null);
  const effort = anyway !== null && rank(anyway) > rank(above) ? anyway : above;
  return { effort, step: rank(effort) > high ? 'more_effort' : 'same', asItIs: own >= high };
}

// The model that may be given clear work in place of the usual one: the one a tier below it. Null where the usual one is not
// known, and where only the agent's smallest tier is below it, which never does the work. `usual`: its name, else the models
// that were reported.
export function lighterThan(usual: readonly string[], table: ModelTable): string | null {
  const own = strongest(usual, table);
  const tier = own === null ? null : table.tier(own);
  return tier === null || tier < 2 ? null : table.at(tier - 1);
}

// The model that does large work, and takes over work that still comes back, in place of the usual one: the one a tier above
// it. Null where the usual one is not known, and where there is none above it.
export function strongerThan(usual: readonly string[], table: ModelTable): string | null {
  const own = strongest(usual, table);
  const tier = own === null ? null : table.tier(own);
  return tier === null ? null : table.at(tier + 1);
}

// The looks to try, in order: the next is taken where the agent does not offer the one before.
export function lookChoices(wish: LookWish, table: ModelTable): LookChoice[] {
  const work = strongest(wish.work, table) ?? wish.work[0] ?? null;
  const tier = work === null ? null : table.tier(work);
  const choices: LookChoice[] = [];
  const add = (choice: LookChoice): void => {
    if (!choices.some((c) => c.model === choice.model && c.effort === choice.effort)) choices.push(choice);
  };
  if (wish.named !== null) {
    const named = table.tier(wish.named);
    if (tier === null || named === null || named >= tier) add({ model: wish.named, effort: named !== null && named === tier ? table.moreEffort(wish.named) : null, step: 'named' });
  }
  const above = tier === null ? null : table.at(tier + 1);
  if (above !== null) add({ model: above, effort: null, step: 'above' });
  const raised = work === null ? null : keptUp(work, table, wish.asked);
  const more = raised ?? { effort: work === null ? null : table.moreEffort(work), step: 'more_effort' as const, asItIs: true };
  if (more.effort !== null) add({ model: work, effort: more.effort, step: more.step });
  if (more.asItIs) add({ model: work, effort: null, step: 'same' });
  return choices;
}

// The models that wrote an answer, the one that wrote most first. Empty where none is named.
export function writersOf(usage: readonly UsageEntry[]): string[] {
  const wrote = new Map<string, number>();
  for (const m of usage.flatMap((u) => u.models ?? [])) wrote.set(m.model, (wrote.get(m.model) ?? 0) + (m.outputTokens ?? 0));
  return [...wrote].sort((a, b) => b[1] - a[1]).map(([model]) => model);
}

// The models that did the work of an order, from what its attempts reported: what the second look is counted from. Where
// the planning has a model of its own, the drafting is left out: the model that planned is not one that worked.
export function modelsOfWork(attempts: readonly { purpose: string; response: { usage: UsageEntry[] } | null }[], planningHasItsOwn: boolean): string[] {
  const worked = planningHasItsOwn ? attempts.filter((a) => a.purpose !== 'intake') : attempts;
  return [...new Set(worked.flatMap((a) => (a.response?.usage ?? []).flatMap((u) => (u.models ?? []).map((m) => m.model))))];
}

// What a second look at the work of an order is chosen by. Where a lighter model worked, the usual one stands beside it, so
// that the look is no weaker than after its work. `usual`: the model the owner named, null where they named none.
export function workToLookAt(calls: readonly { purpose: string; meantFor: string | null; effort: WorkEffort | null; response: { usage: UsageEntry[] } | null }[], planningHasItsOwn: boolean, usual: string | null): { work: string[]; asked: NonNullable<LookWish['asked']> } {
  const beside = usual !== null && calls.some((c) => c.meantFor === 'lighter') ? [usual] : [];
  return {
    work: [...new Set([...modelsOfWork(calls, planningHasItsOwn), ...beside])],
    // One with no step on record counts as medium, and so does the try of a lighter model: the usual one would have begun there.
    asked: calls.filter((c) => c.purpose === 'execute').map((c) => (c.meantFor === 'lighter' ? { models: [], effort: 'medium' } : { models: modelsOfWork([c], false), effort: c.effort ?? 'medium' })),
  };
}

// The model that answered: the one that wrote most, since an agent may use a small one beside it. Null where none is named.
export const answeredBy = (usage: readonly UsageEntry[]): string | null => writersOf(usage)[0] ?? null;

// Whether two answers came from the same: the one that wrote most in each had a part in the other. With a small model beside the
// main one it is chance which of the two writes more. Not known is not another.
export const sameWriters = (a: readonly string[], b: readonly string[]): boolean => {
  const [mostA, mostB] = [a[0], b[0]];
  return mostA === undefined || mostB === undefined || (b.includes(mostA) && a.includes(mostB));
};

// Whether an answer came from a model weaker than the work's, which is no second look. Not known is not weaker.
export function weakerThanWork(answered: string | null, work: readonly string[], table: ModelTable): boolean {
  const own = answered === null ? null : table.tier(answered);
  const best = strongest(work, table);
  return own !== null && best !== null && own < (table.tier(best) ?? 0);
}

// --- Claude -----------------------------------------------------------------------------

const CLAUDE = ['haiku', 'sonnet', 'opus', 'fable'] as const;
type ClaudeFamily = (typeof CLAUDE)[number];

// The family of a Claude model and its version, 5.6 as 506. A bare alias ("opus") means the newest; an ID with no version after its family is an old one.
function claudeModel(model: string): { family: ClaudeFamily; version: number } | null {
  const found = /(haiku|sonnet|opus|fable)(?:-(\d{1,2})(?!\d)(?:[-.](\d{1,2})(?!\d))?)?/.exec(model);
  if (!found) return null;
  const family = found[1] as ClaudeFamily;
  if (found[2] !== undefined) return { family, version: Number(found[2]) * 100 + Number(found[3] ?? 0) };
  return { family, version: model.replace(/\[.*\]$/, '') === family ? Number.POSITIVE_INFINITY : 0 };
}

const ALL_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// What Codex has above it. A model may work with one by itself, and none is asked for.
const BEYOND_MAX = ['ultra', 'persistent'];

// The efforts a Claude model has and the one Claude Code uses by itself.
function claudeEfforts(model: string): { levels: string[]; standard: string } | null {
  const found = claudeModel(model);
  if (!found) return null;
  const { family, version } = found;
  const medium = { fable: 502, opus: 505, sonnet: 505, haiku: 505 }[family];
  const all = { fable: 0, opus: 407, sonnet: 500, haiku: 505 }[family];
  if (version >= all) return { levels: ALL_EFFORTS, standard: version >= medium ? 'medium' : family === 'opus' && version === 407 ? 'xhigh' : 'high' };
  if (version === 406 && (family === 'opus' || family === 'sonnet')) return { levels: ['low', 'medium', 'high', 'max'], standard: 'high' };
  return null;
}

export const nextEffort = (levels: readonly string[], standard: string): string | null => {
  const at = levels.indexOf(standard);
  return at < 0 ? null : (levels[at + 1] ?? null);
};

// `mayFable`: Fable is taken without the owner naming it. Where a subscription pays it can bill to usage credits instead of the
// plan, and Claude Code does so without asking in a call that is not interactive.
// `effort`: what every call is made with, where the caller sets it itself.
export const claudeTable = (options: { mayFable: boolean; ids?: Partial<Record<ClaudeFamily, string>>; effort?: string }): ModelTable => ({
  tier: (model) => {
    const found = claudeModel(model);
    return found ? CLAUDE.indexOf(found.family) : null;
  },
  moreEffort: (model) => {
    const efforts = claudeEfforts(model);
    return efforts ? nextEffort(efforts.levels, options.effort ?? efforts.standard) : null;
  },
  standard: (model) => options.effort ?? claudeEfforts(model)?.standard ?? null,
  levels: (model) => claudeEfforts(model)?.levels ?? [],
  at: (tier) => {
    const family = CLAUDE[tier];
    if (family === undefined || (family === 'fable' && !options.mayFable)) return null;
    return options.ids ? (options.ids[family] ?? null) : family;
  },
});

// The levels a Claude model can be asked to work with. All of them where nothing tells which model it is.
export function claudeWorkEfforts(model: string | null, reported: readonly string[] = []): readonly WorkEffort[] {
  const usual = model ?? strongest(reported, claudeTable({ mayFable: false }));
  if (usual === null || claudeModel(usual) === null) return WORK_EFFORTS;
  const levels = claudeEfforts(usual)?.levels ?? [];
  return WORK_EFFORTS.filter((level) => levels.includes(level));
}

// Whether a choice can bill beyond the plan: a subscription pays for Claude Code and the owner names a model of the Fable
// family, which Claude Code takes from usage credits without asking in a call that is not interactive.
export const billedBeyondPlan = (executor: string, billing: string | null, models: readonly (string | null | undefined)[]): boolean =>
  executor === 'claude-code' && billing !== null && billing.startsWith('subscription:') && models.some((model) => !!model && claudeModel(model)?.family === 'fable');

// Whether letting a stronger model do work can bring in one that bills beyond the plan: a subscription pays for Claude Code,
// and the model above the usual one is of the Fable family. `usual` is null where the owner names no model, and then it may be.
export const strongerBeyondPlan = (executor: string, billing: string | null, usual: string | null): boolean => {
  const above = usual === null ? 'fable' : strongerThan([usual], claudeTable({ mayFable: true }));
  return billedBeyondPlan(executor, billing, [above]);
};

// Why a switch for another model than the usual one does nothing, as far as the names tell: the usual model has no tier below
// it that may work, or none above it, or it is not named while the planning has a model of its own, so that nothing tells
// which it is until a call of the work did. Null where it may act, and where a name says nothing.
export function idleSwitch(which: 'lighter' | 'stronger', executor: string, model: string | null, planningModel: string | null): IdleSwitch | null {
  // The model API has a default of its own, which is known.
  if (model === null) return planningModel !== null && executor !== 'model-api' ? 'unnamed' : null;
  const table = executor === 'codex-cli' ? codexTable([]) : claudeTable({ mayFable: true });
  const tier = table.tier(model);
  if (tier === null) return null;
  if (which === 'lighter') return tier < 2 ? 'none_below' : null;
  return tier >= (executor === 'codex-cli' ? CODEX : CLAUDE).length - 1 ? 'none_above' : null;
}

// --- Codex ------------------------------------------------------------------------------

const CODEX = ['luna', 'terra', 'sol', 'astra'];

// A model as the account's own list names it (`model/list`).
export interface OfferedModel {
  model: string;
  efforts: string[];
  standard: string | null;
}

const codexTier = (model: string): number | null => {
  const at = CODEX.findIndex((name) => new RegExp(`(?:^|-)${name}(?:-|$)`).test(model));
  return at < 0 ? null : at;
};

const codexVersion = (model: string): number[] => (/(\d+(?:\.\d+)*)/.exec(model)?.[1] ?? '0').split('.').map(Number);
const newer = (a: string, b: string): number => {
  const [x, y] = [codexVersion(a), codexVersion(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
};

// The efforts of a model in the account's list, without those that are never asked for: they hand the work out to several agents.
const codexLevels = (model: string, offered: readonly OfferedModel[]): string[] => (offered.find((o) => o.model === model)?.efforts ?? []).filter((e) => e !== 'ultra' && e !== 'persistent');

// The levels a Codex model can be asked to work with: what the account's list says, else all of them.
export function codexWorkEfforts(model: string | null, reported: readonly string[], offered: readonly OfferedModel[]): readonly WorkEffort[] {
  const usual = model ?? strongest(reported, codexTable(offered));
  const levels = usual === null ? [] : codexLevels(usual, offered);
  return levels.length === 0 ? WORK_EFFORTS : WORK_EFFORTS.filter((level) => levels.includes(level));
}

export const codexTable = (offered: readonly OfferedModel[]): ModelTable => ({
  tier: codexTier,
  moreEffort: (model) => {
    const found = offered.find((o) => o.model === model);
    return found?.standard ? nextEffort(codexLevels(model, offered), found.standard) : null;
  },
  standard: (model) => offered.find((o) => o.model === model)?.standard ?? null,
  levels: (model) => codexLevels(model, offered),
  at: (tier) => offered.map((o) => o.model).filter((m) => codexTier(m) === tier).sort(newer)[0] ?? null,
});
