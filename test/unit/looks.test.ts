// Which model looks a second time, from what did the work: the tables of the
// agents and the order in which the looks are tried.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { UsageEntry, WorkEffort } from '../../src/core/contracts.ts';
import { answeredBy, billedBeyondPlan, idleSwitch, strongerBeyondPlan, strongerThan, claudeTable, claudeWorkEfforts, codexTable, codexWorkEfforts, lighterThan, lookChoices, modelsOfWork, sameWriters, weakerThanWork, workToLookAt, writersOf, type LookWish, type ModelTable } from '../../src/executor/looks.ts';

const shown = (wish: Partial<LookWish>, table: ModelTable): string[] => lookChoices({ work: [], named: null, ...wish }, table).map((c) => `${c.step}: ${c.model ?? 'default'}${c.effort ? ` ${c.effort}` : ''}`);

test('Claude: one tier above the work, else the same model with more effort, else the same; Fable only where it costs nothing the owner did not agree to', () => {
  const plan = claudeTable({ mayFable: false });
  const key = claudeTable({ mayFable: true });
  assert.deepEqual(shown({ work: ['claude-haiku-5-5'] }, plan), ['above: sonnet', 'more_effort: claude-haiku-5-5 high', 'same: claude-haiku-5-5']);
  assert.deepEqual(shown({ work: ['claude-haiku-5-5', 'claude-sonnet-5-6'] }, plan), ['above: opus', 'more_effort: claude-sonnet-5-6 high', 'same: claude-sonnet-5-6'], 'the strongest model that worked counts');
  assert.deepEqual(shown({ work: ['claude-opus-5-6[1m]'] }, plan), ['more_effort: claude-opus-5-6[1m] high', 'same: claude-opus-5-6[1m]']);
  assert.deepEqual(shown({ work: ['claude-opus-5-6'] }, key)[0], 'above: fable');
  assert.deepEqual(shown({ work: ['claude-fable-5-2'] }, key), ['more_effort: claude-fable-5-2 high', 'same: claude-fable-5-2']);
  // What a model works with by itself, and the step after it.
  for (const [model, effort] of [['opus', 'high'], ['claude-opus-5-1', 'xhigh'], ['claude-opus-4-7', 'max'], ['claude-opus-4-6', 'max'], ['claude-opus-4-5-20251101', null], ['claude-sonnet-5', 'xhigh'], ['claude-haiku-4-5', null], ['claude-3-5-sonnet-20241022', null], ['another', null]] as const) {
    assert.equal(plan.moreEffort(model), effort, model);
  }
  assert.equal(claudeTable({ mayFable: false, effort: 'high' }).moreEffort('claude-opus-5-5'), 'xhigh', 'where every call is made at one effort');
});

test('the model the owner names goes first, never one below the work, and at the same tier with more effort', () => {
  const plan = claudeTable({ mayFable: false });
  assert.equal(shown({ work: ['claude-opus-5-6'], named: 'fable' }, plan)[0], 'named: fable');
  assert.equal(shown({ work: ['claude-opus-5-6'], named: 'opus' }, plan)[0], 'named: opus high');
  assert.equal(shown({ work: ['claude-opus-5-6'], named: 'sonnet' }, plan)[0], 'more_effort: claude-opus-5-6 high', 'a weaker one is left out');
  assert.deepEqual(shown({ named: 'opus' }, plan), ['named: opus', 'same: default'], 'nothing known of the work');
  assert.deepEqual(shown({}, plan), ['same: default']);
});

test("the work's own model looks one level above the highest effort it worked with, never less than it would, and at most max", () => {
  const plan = claudeTable({ mayFable: false });
  const worked = (...efforts: string[]): Partial<LookWish> => ({ work: ['claude-opus-5-6'], asked: efforts.map((effort) => ({ models: ['claude-opus-5-6'], effort })) });
  // It is asked as it is where that is no less than it worked with, and never where it is.
  for (const [efforts, looks] of [[['medium'], ['more_effort: claude-opus-5-6 high', 'same: claude-opus-5-6']], [['medium', 'high'], ['more_effort: claude-opus-5-6 xhigh']], [['xhigh', 'medium'], ['more_effort: claude-opus-5-6 max']], [['max'], ['same: claude-opus-5-6 max']]] as const) {
    assert.deepEqual(shown(worked(...efforts), plan), looks, String(efforts));
  }
  // Where a model is asked more than medium anyway, not less than that.
  assert.deepEqual(shown({ work: ['claude-opus-5-1'], asked: [{ models: [], effort: 'medium' }] }, plan), ['more_effort: claude-opus-5-1 xhigh', 'same: claude-opus-5-1']);
  // An attempt of another model says nothing of this one, and the tier above is asked as it was.
  assert.deepEqual(shown({ work: ['claude-sonnet-5-6'], asked: [{ models: ['claude-opus-5-6'], effort: 'max' }] }, plan), ['above: opus', 'more_effort: claude-sonnet-5-6 high', 'same: claude-sonnet-5-6']);
  // A level the model does not have is passed over, and ultra is never asked for.
  assert.deepEqual(shown({ work: ['claude-opus-4-6'], asked: [{ models: [], effort: 'high' }] }, plan), ['more_effort: claude-opus-4-6 max', 'same: claude-opus-4-6']);
  const offered = [{ model: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], standard: 'max' }];
  assert.deepEqual(shown({ work: ['gpt-6.2-sol'], asked: [{ models: [], effort: 'max' }] }, codexTable(offered)), ['same: gpt-6.2-sol max', 'same: gpt-6.2-sol']);
  // One that works at the top by itself is not asked for less.
  for (const standard of ['max', 'ultra']) assert.deepEqual(shown({ work: ['gpt-6.2-sol'], asked: [{ models: [], effort: 'medium' }] }, codexTable([{ ...offered[0]!, standard }])), ['more_effort: gpt-6.2-sol max', 'same: gpt-6.2-sol'], standard);
  assert.equal(codexTable(offered).moreEffort('gpt-6.2-sol'), null);
});

test('the model for clear work is the one a tier below the usual one, never the smallest, and none where the usual one is not known', () => {
  const plan = claudeTable({ mayFable: false });
  assert.deepEqual([['claude-fable-5-2'], ['claude-opus-5-6[1m]'], ['sonnet'], ['claude-haiku-5-5'], ['another'], []].map((usual) => lighterThan(usual, plan)), ['opus', 'sonnet', null, null, null, null]);
  assert.equal(lighterThan(['claude-haiku-5-5', 'claude-opus-5-6'], plan), 'sonnet', 'the strongest that was reported is the usual one');
  const at = (model: string): { model: string; efforts: string[]; standard: string } => ({ model, efforts: ['medium', 'high'], standard: 'medium' });
  assert.equal(lighterThan(['gpt-6.2-sol'], codexTable([at('gpt-6-luna'), at('gpt-6.1-terra'), at('gpt-6.2-sol')])), 'gpt-6.1-terra');
  assert.equal(lighterThan(['gpt-6.2-sol'], codexTable([at('gpt-6.2-sol')])), null, 'the account has none');
});

test('a model has the levels its agent says, and one that nothing is known of has all', () => {
  assert.deepEqual(claudeWorkEfforts('claude-opus-4-6'), ['medium', 'high', 'max']);
  assert.deepEqual(claudeWorkEfforts(null, ['claude-haiku-5-5', 'claude-opus-4-5-20251101']), [], 'the strongest that was reported');
  assert.deepEqual(claudeWorkEfforts('another'), ['medium', 'high', 'xhigh', 'max']);
  const offered = [{ model: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'ultra'], standard: 'low' }];
  assert.deepEqual(codexWorkEfforts(null, ['gpt-6.2-sol'], offered), ['medium', 'high']);
  assert.deepEqual(codexWorkEfforts('gpt-9', [], offered), ['medium', 'high', 'xhigh', 'max']);
});

test('Codex: the tiers are looked up in the list of the account, the newest of a tier is taken', () => {
  const offered = [
    { model: 'gpt-6-luna', efforts: ['low', 'medium', 'high'], standard: 'medium' },
    { model: 'gpt-6.1-terra', efforts: ['low', 'medium', 'high', 'xhigh'], standard: 'medium' },
    { model: 'gpt-6-astra', efforts: ['low', 'medium', 'high', 'xhigh'], standard: 'high' },
    { model: 'gpt-6.2-astra', efforts: ['low', 'medium', 'high', 'xhigh'], standard: 'xhigh' },
    { model: 'gpt-6.2-sol', efforts: ['medium', 'high'], standard: 'medium' },
  ];
  assert.deepEqual(shown({ work: ['gpt-6.2-sol'] }, codexTable(offered)), ['above: gpt-6.2-astra', 'more_effort: gpt-6.2-sol high', 'same: gpt-6.2-sol']);
  assert.deepEqual(shown({ work: ['gpt-6.2-astra'] }, codexTable(offered)), ['same: gpt-6.2-astra'], 'no tier and no effort above');
  assert.deepEqual(shown({ work: ['gpt-6.1-terra'] }, codexTable(offered.filter((o) => !o.model.includes('sol')))), ['more_effort: gpt-6.1-terra high', 'same: gpt-6.1-terra'], 'the account does not have the tier above');
  assert.deepEqual(shown({ work: ['gpt-6.1-terra'] }, codexTable([])), ['same: gpt-6.1-terra'], 'no list');
});

test('the model that answered is the one that wrote most, and a weaker one than the work\'s is no second look', () => {
  const entry = (...models: [string, number | null][]): UsageEntry => ({ models: models.map(([model, outputTokens]) => ({ model, outputTokens })) }) as unknown as UsageEntry;
  assert.equal(answeredBy([entry(['claude-haiku-5-5', 40], ['claude-opus-5-6', 900]), entry(['claude-opus-5-6', 100])]), 'claude-opus-5-6');
  assert.deepEqual(writersOf([entry(['claude-haiku-5-5', 40], ['claude-opus-5-6', 900])]), ['claude-opus-5-6', 'claude-haiku-5-5']);
  assert.deepEqual([sameWriters(['a', 'b'], ['b', 'a']), sameWriters(['a'], []), sameWriters(['b'], ['a', 'b']), sameWriters(['c', 'a'], ['a'])], [true, true, false, false]);
  assert.equal(answeredBy([entry(['a', null])]), 'a');
  assert.equal(answeredBy([{ models: null } as unknown as UsageEntry]), null);
  const table = claudeTable({ mayFable: false });
  assert.equal(weakerThanWork('claude-sonnet-5-6', ['claude-opus-5-6'], table), true);
  assert.equal(weakerThanWork('claude-opus-5-5', ['claude-opus-5-6', 'claude-haiku-5-5'], table), false);
  assert.equal(weakerThanWork(null, ['claude-opus-5-6'], table), false);
  assert.equal(weakerThanWork('claude-sonnet-5-6', [], table), false);
});

test("the model that only planned did not do the work, where the planning has one of its own", () => {
  const said = (model: string): { usage: UsageEntry[] } => ({ usage: [{ models: [{ model }] } as unknown as UsageEntry] });
  const attempts = [{ purpose: 'intake', response: said('opus') }, { purpose: 'execute', response: said('sonnet') }, { purpose: 'execute', response: said('sonnet') }, { purpose: 'execute', response: null }];
  assert.deepEqual(modelsOfWork(attempts, false), ['opus', 'sonnet']);
  assert.deepEqual(modelsOfWork(attempts, true), ['sonnet']);
  // After the try of a lighter model the look is chosen as after the usual one's work, whichever of them made the result.
  const call = (model: string, meantFor: 'lighter' | null, effort: WorkEffort | null) => ({ purpose: 'execute', meantFor, effort, response: said(model) });
  const plan = claudeTable({ mayFable: false });
  const looks = (calls: Parameters<typeof workToLookAt>[0], usual: string, table = plan): string[] => shown(workToLookAt(calls, true, usual), table);
  const tried = call('claude-sonnet-5-6', 'lighter', 'high');
  assert.deepEqual(looks([tried], 'opus'), ['more_effort: opus high', 'same: opus']);
  assert.deepEqual(looks([tried, call('claude-opus-5-6', null, 'medium')], 'opus'), looks([call('claude-opus-5-6', null, null)], 'opus'));
  // Also where the usual one works with less than medium by itself, or nothing tells with how much.
  for (const standard of ['low', null]) {
    const codex = codexTable(['gpt-6.2-sol', 'gpt-6.2-astra'].map((model) => ({ model, efforts: ['low', 'medium', 'high'], standard })));
    const after = looks([call('gpt-6.2-sol', 'lighter', 'high')], 'gpt-6.2-astra', codex);
    assert.equal(after[0], 'more_effort: gpt-6.2-astra high', String(standard));
    assert.deepEqual(after, looks([call('gpt-6.2-astra', null, 'medium')], 'gpt-6.2-astra', codex), String(standard));
  }
});

test('the stronger model is the one a tier above the usual one, and Fable only where the table may name it', () => {
  const plan = claudeTable({ mayFable: true });
  assert.deepEqual([['claude-haiku-5-5'], ['claude-sonnet-5-6'], ['claude-opus-5-6[1m]'], ['claude-fable-5-2'], ['another'], []].map((usual) => strongerThan(usual, plan)), ['sonnet', 'opus', 'fable', null, null, null]);
  assert.equal(strongerThan(['claude-opus-5-6'], claudeTable({ mayFable: false })), null, 'the looks are not given Fable by it');
  const at = (model: string): { model: string; efforts: string[]; standard: string } => ({ model, efforts: ['medium', 'high'], standard: 'medium' });
  assert.equal(strongerThan(['gpt-6.1-terra'], codexTable([at('gpt-6.1-terra'), at('gpt-6.2-sol')])), 'gpt-6.2-sol');
  assert.equal(strongerThan(['gpt-6.2-sol'], codexTable([at('gpt-6.2-sol')])), null, 'the account has none');

  // What the switch can bring in that bills beyond the plan: Fable, above Opus or above a model nothing names.
  assert.deepEqual([null, 'opus', 'claude-opus-5-6', 'sonnet', 'haiku'].map((model) => strongerBeyondPlan('claude-code', 'subscription:max', model)), [true, true, true, false, false]);
  assert.deepEqual([strongerBeyondPlan('claude-code', 'api_key:K', 'opus'), strongerBeyondPlan('codex-cli', 'subscription:plus', null)], [false, false]);

  // A switch that does nothing as the names stand.
  assert.deepEqual([idleSwitch('lighter', 'claude-code', 'sonnet', null), idleSwitch('lighter', 'claude-code', 'opus', null), idleSwitch('stronger', 'claude-code', 'fable', null), idleSwitch('stronger', 'claude-code', 'opus', null)], ['none_below', null, 'none_above', null]);
  assert.deepEqual([idleSwitch('stronger', 'codex-cli', 'gpt-6.2-astra', null), idleSwitch('lighter', 'codex-cli', 'gpt-6-luna', null), idleSwitch('stronger', 'claude-code', 'another', null)], ['none_above', 'none_below', null]);
  // With no model named and one for the planning, nothing tells which the usual one is. The model API's own default does.
  assert.deepEqual([idleSwitch('lighter', 'claude-code', null, 'opus'), idleSwitch('stronger', 'codex-cli', null, 'gpt-6.2-sol'), idleSwitch('stronger', 'claude-code', null, null), idleSwitch('stronger', 'model-api', null, 'opus')], ['unnamed', 'unnamed', null, null]);
});

test('Fable named where a subscription pays for Claude Code can bill beyond the plan, and nothing else does', () => {
  assert.equal(billedBeyondPlan('claude-code', 'subscription:max', [null, 'claude-fable-5-2']), true);
  assert.equal(billedBeyondPlan('claude-code', 'subscription:max', ['fable']), true);
  for (const [executor, billing, model] of [['claude-code', 'subscription:max', 'opus'], ['claude-code', 'api_key:K', 'fable'], ['model-api', 'api_key:K', 'fable'], ['claude-code', null, 'fable']] as const) assert.equal(billedBeyondPlan(executor, billing, [model, undefined]), false, `${executor} ${billing} ${model}`);
});
