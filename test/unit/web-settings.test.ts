// The page of a project's settings: it shows what is in force, lists what the owner changed, and sends that and no more.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { DeliveryChoice, ExecutorChoice, InitOffer, MachineConnection, ProgramFound, SourceSet } from '../../src/core/contracts.ts';
import type { ProjectSettings } from '../../src/core/page-views.ts';
import { NOTHING_CHANGED, partsOf, settingsPlan, settled, type Changed } from '../../src/web/settings/plan.ts';

const connection = (executor: string, status: MachineConnection['status'], billingSource: string | null) => ({ executor, status, billingSource, program: executor, version: '1', detail: null }) as MachineConnection;
const program = (name: 'gh' | 'glab', state: ProgramFound['state']): ProgramFound => ({ name, remote: 'origin', state, detail: null, login: `${name} auth login`, install: 'https://example.invalid' });
const github = { name: 'origin', host: 'github.com', path: 'owner/app', service: 'github' as const };
const requests: DeliveryChoice = { way: 'request', mainLine: 'main', remote: { ...github, web: 'https://github.com' }, with: 'gh', credential: null };
const claude = { executor: 'claude-code', model: null, billingSource: 'subscription:max', credential: null, budget: { maxAttempts: 3, maxTokens: 500 }, callTimeoutSeconds: 1800 } as unknown as ExecutorChoice;
const files = (...paths: string[]) => ({ contextSources: paths.map((path) => ({ path })), skills: [] }) as unknown as SourceSet;

interface Given {
  delivery?: DeliveryChoice;
  offer?: Partial<InitOffer>;
  executor?: ExecutorChoice | null;
  connections?: MachineConnection[];
  def?: ProjectSettings['look']['machineDefault'];
  saved?: SourceSet;
  toSave?: SourceSet;
  discovered?: SourceSet;
  policy?: object;
  rules?: boolean;
}
function settings(given: Given = {}): ProjectSettings {
  const delivery = given.delivery ?? requests;
  const saved = given.saved ?? files('AGENTS.md');
  return {
    look: {
      branches: ['feature/basket', 'main'],
      preview: {
        root: '/made-up/app', registered: true, projectId: 'prj_1', skipped: [], saved, toSave: given.toSave ?? saved, discovered: given.discovered ?? files('AGENTS.md'),
        offer: { repository: { status: 'ok', mainLine: 'main' }, remotes: [github], delivery, page: 'bun run dev', pageFound: 'bun run start', programs: [program('gh', 'ready')], ...given.offer },
      },
      connections: given.connections ?? [connection('claude-code', 'ready', 'subscription:max'), connection('codex-cli', 'ready', 'subscription:pro'), connection('model-api', 'login_required', null)],
      machineDefault: given.def ?? null,
      wallInForce: true,
      rules: given.rules === false ? null : { byItself: { digest: 'd1' }, asking: { digest: 'd2' } },
    },
    executor: given.executor === undefined ? claude : given.executor,
    delivery,
    policy: { projectId: 'prj_1', accepted: null, file: { status: 'missing' }, upToDate: true, ...given.policy },
    checks: {},
  } as unknown as ProjectSettings;
}
const change = (given: ProjectSettings, more: Partial<Changed>, line: string | null = null) => {
  const changed = { ...NOTHING_CHANGED, ...more };
  const plan = settingsPlan(given, changed, line);
  return { plan, parts: partsOf(given, plan, changed) };
};

const alone = { accepted: { source: 'basic', digest: 'd1', rules: { deliversByItself: true } } };
const UNTOUCHED: [string, Given][] = [
  ['a request made with a program', {}],
  ['a program that is ready and was not chosen', { delivery: { ...requests, with: 'git' } }],
  ['a program that was chosen and is not logged in now', { offer: { programs: [program('gh', 'login')] } }],
  ['a branch on this machine', { delivery: { way: 'branch', mainLine: 'main' } }],
  ['straight into the folder, though there is a remote', { delivery: { way: 'directory' } }],
  ['a page nobody was asked about', { offer: { page: null } }],
  ['a document found since', { toSave: files('AGENTS.md', 'CLAUDE.md') }],
  ['a document that was left out', { saved: { ...files('AGENTS.md'), leftOut: ['README.md'] }, discovered: files('AGENTS.md', 'README.md') }],
  ['a document that is gone', { saved: files('AGENTS.md', 'gone.md'), toSave: files('AGENTS.md') }],
  ['a main line that is gone', { offer: { repository: { status: 'ok', mainLine: 'trunk' } }, delivery: { way: 'branch', mainLine: 'main' } }],
  ['a remote that is gone', { offer: { remotes: [] } }],
  ['a repository that is gone', { offer: { repository: { status: 'none' }, remotes: [] } }],
  ['no AI, though one is ready', { executor: null }],
  ['an AI that is not logged in now', { connections: [connection('claude-code', 'login_required', null), connection('codex-cli', 'ready', 'subscription:pro')] }],
  ['an AI this machine does not name any more', { connections: [connection('codex-cli', 'ready', 'subscription:pro')] }],
  ['another payer than the one agreed to', { connections: [connection('claude-code', 'ready', 'subscription:pro')] }],
  ['rules that let it work by itself', { policy: alone }],
  ['rules in a file of its own', { rules: false, policy: { file: { status: 'ok' } } }],
];
test.each(UNTOUCHED)('untouched there is nothing to save: %s', (_, given) => {
  const { plan, parts } = change(settings(given), {});
  assert.deepEqual([plan.changes, parts], [[], []]);
});

test('one setting is sent and the others are not: the command of the page, and no word about documents, results or the AI', () => {
  const { plan, parts } = change(settings({ toSave: files('AGENTS.md', 'CLAUDE.md') }), { page: ' bun run web ' });
  assert.deepEqual(plan.changes, ['page']);
  assert.deepEqual(parts, [{ method: 'project.init', changes: ['page'], params: { cwd: '/made-up/app', path: '.', mode: 'accept', add: [], exclude: [], keepSources: true, deliver: null, mainLine: null, remote: null, service: null, makeRepository: false, page: 'bun run web', with: null } }]);
  assert.equal(change(settings(), { page: '' }).parts[0]?.params.page, 'none');
});

test('documents: one is left out, one found since is taken, one left out before is taken again, and what stays off is told', () => {
  const given = settings({ saved: { ...files('AGENTS.md', 'b.md'), leftOut: ['README.md'] }, toSave: files('AGENTS.md', 'b.md', 'new.md', 'other.md'), discovered: files('AGENTS.md', 'README.md', 'new.md', 'other.md') });
  const { plan, parts } = change(given, { docs: { 'b.md': false, 'new.md': true, 'README.md': true }, added: ['docs/x.md'] });
  assert.deepEqual(plan.documents.map((d) => [d.path, d.on, d.fresh ?? false]), [['AGENTS.md', true, false], ['b.md', false, false], ['new.md', true, true], ['other.md', false, true], ['README.md', true, false]]);
  assert.deepEqual([parts.length, parts[0]?.params.keepSources, parts[0]?.params.add, parts[0]?.params.exclude, parts[0]?.params.deliver], [1, false, ['docs/x.md', 'README.md'], ['b.md', 'other.md'], null]);
  // One that cannot be read any more stays accepted until the documents are saved, and is named as going then.
  const gone = settings({ saved: files('AGENTS.md', 'gone.md'), toSave: files('AGENTS.md') });
  assert.deepEqual([change(gone, {}).plan.gone, change(gone, {}).plan.dropped, change(gone, { added: ['x.md'] }).plan.dropped], [['gone.md'], [], ['gone.md']]);
});

test('results: another way takes the page and the main line that go with it, and a program is named only where it is another one', () => {
  const folder = settings({ delivery: { way: 'directory' }, offer: { page: null } });
  const { plan, parts } = change(folder, { way: 'request:origin' });
  assert.deepEqual(plan.changes, ['results', 'mainLine', 'page']);
  const { deliver, mainLine, remote, service, with: used, page } = parts[0]?.params ?? {};
  assert.deepEqual([deliver, mainLine, remote, service, used, page], ['request', 'main', 'origin', 'github', 'gh', 'bun run start']);
  // A main line of its own leaves the program as it is, which may not be ready now; a program is named by itself too.
  const line = change(settings({ offer: { repository: { status: 'ok', mainLine: 'feature/basket' }, programs: [program('gh', 'login')] } }), {}, 'feature/basket');
  assert.deepEqual([line.plan.changes, line.parts[0]?.params.mainLine, line.parts[0]?.params.with, line.plan.used], [['mainLine'], 'feature/basket', null, 'gh']);
  assert.deepEqual([change(settings(), { program: 'git' }).parts[0]?.params.with, change(settings(), { program: 'git' }).plan.changes], ['git', ['results']]);
  assert.deepEqual(change(settings(), { way: 'directory' }).parts[0]?.params, { ...parts[0]?.params, deliver: 'directory', mainLine: null, remote: null, service: null, page: null, with: null });
});

test('a remote that leads elsewhere now is not taken for the one that was chosen: its program and token are not kept, and it is chosen anew', () => {
  const moved = settings({ delivery: { ...requests, credential: 'env:TOKEN' } as DeliveryChoice, offer: { remotes: [{ name: 'origin', host: 'gitlab.com', path: 'owner/app', service: 'gitlab' }], programs: [program('glab', 'ready')] } });
  const { plan, parts } = change(moved, {}, 'main');
  assert.deepEqual([plan.lost, plan.way, plan.token, plan.changes, parts], [{ what: 'moved', name: 'origin' }, null, null, [], []]);
  const anew = change(moved, { way: 'request:origin' });
  assert.deepEqual([anew.plan.changes, anew.plan.tokenDropped, anew.parts[0]?.params.service, anew.parts[0]?.params.with], [['results'], 'env:TOKEN', 'gitlab', 'glab']);
  // The same host and path at another port or scheme is another address to the service, which forgets both there.
  const port = settings({ offer: { remotes: [{ ...github, web: 'https://github.com:8443' }] } });
  assert.deepEqual([change(port, {}).plan.lost, change(port, {}).plan.changes], [{ what: 'moved', name: 'origin' }, []]);
  assert.equal(change(settings({ offer: { remotes: [{ ...github, web: 'https://github.com' }] } }), {}).plan.lost, null);
  const kept = settings({ delivery: { ...requests, credential: 'env:TOKEN' } as DeliveryChoice });
  assert.deepEqual([change(kept, { program: 'git' }).plan.tokenDropped, change(kept, { program: 'git' }).plan.token, change(kept, { way: 'branch' }).plan.tokenDropped], [null, 'env:TOKEN', 'env:TOKEN']);
});

test('open orders to a remote that results do not go to any more are said to lose its program and token', () => {
  const [withToken, plain] = [{ ...requests, with: 'git', credential: 'env:TOKEN' } as DeliveryChoice, { ...requests, with: 'git' } as DeliveryChoice];
  const ofPlan = (given: Given, more: Partial<Changed>): boolean => change(settings(given), more).plan.plainThere;
  assert.deepEqual([ofPlan({}, { way: 'branch' }), ofPlan({ delivery: withToken }, { way: 'directory' }), ofPlan({ delivery: plain }, { way: 'branch' })], [true, true, false]);
  assert.deepEqual([ofPlan({}, { program: 'git' }), ofPlan({}, {}), ofPlan({ delivery: { way: 'branch', mainLine: 'main' } }, { way: 'directory' })], [false, false, false]);
});

test('what is gone is named, and nothing is chosen in its place', () => {
  const line = settings({ offer: { repository: { status: 'ok', mainLine: 'trunk' } } });
  assert.deepEqual([change(line, {}).plan.lost, change(line, {}).plan.mainLine], [{ what: 'line', name: 'main' }, null]);
  assert.equal(change(line, { way: 'branch' }).plan.needsLine, true);
  assert.deepEqual([change(line, {}, 'trunk').plan.changes, change(line, {}, 'trunk').plan.lost], [['mainLine'], null]);
  assert.deepEqual(change(settings({ offer: { remotes: [] } }), {}).plan.lost, { what: 'remote', name: 'origin' });
  assert.deepEqual(change(settings({ offer: { repository: { status: 'none' }, remotes: [] } }), {}).plan.lost, { what: 'repository' });
});

test('the AI: the limits stay with another one, the model is its own, and each value that is sent and was another is listed', () => {
  const kept = { projectId: 'prj_1', executor: 'claude-code', billing: 'subscription:max', credential: null, model: null, maxTokens: 500, maxAttempts: 3, callTimeoutSeconds: 1800 };
  assert.deepEqual(change(settings(), { attempts: '5' }).parts, [{ method: 'config.executor', changes: ['attempts'], params: { ...kept, maxAttempts: 5 } }]);
  assert.deepEqual(change(settings(), { model: 'opus', minutes: '1.5' }).parts[0]?.params, { ...kept, model: 'opus', callTimeoutSeconds: 90 });
  assert.equal(change(settings(), { attempts: ' ' }).parts[0]?.params.maxAttempts, null);
  // A number that was not named is not shown as one, and is sent on as not named.
  const unnamed = change(settings({ executor: { ...claude, attemptsNamed: false } }), { model: 'opus' });
  assert.deepEqual([unnamed.plan.fields.attempts, unnamed.plan.changes, unnamed.parts[0]?.params.maxAttempts], ['', ['model'], null]);
  const other = { ...kept, executor: 'codex-cli', billing: 'subscription:pro' };
  assert.deepEqual(change(settings(), { agent: 'codex-cli' }).parts, [{ method: 'config.executor', changes: ['who'], params: other }]);
  assert.deepEqual(change(settings({ executor: { ...claude, model: 'opus' } }), { agent: 'codex-cli' }).parts, [{ method: 'config.executor', changes: ['who', 'model'], params: other }]);
  const def = { executor: 'codex-cli', model: 'm', billingSource: 'subscription:pro', credential: null, budget: { maxAttempts: 2, maxTokens: null }, callTimeoutSeconds: 100 } as unknown as Given['def'];
  assert.deepEqual(change(settings({ def }), { agent: 'codex-cli' }).parts, [{ method: 'config.executor', changes: ['who', 'model'], params: { ...other, model: 'm' } }]);
  // A limit of tokens that comes with the first one is a change like the others.
  const limited = change(settings({ def: { ...def, budget: { maxAttempts: 3, maxTokens: 900 } } as Given['def'], executor: null }), { agent: 'codex-cli' });
  assert.deepEqual([limited.plan.changes, limited.parts[0]?.changes, limited.parts[0]?.params.maxTokens], [['who', 'model', 'attempts', 'minutes', 'tokens'], ['who', 'model', 'attempts', 'minutes', 'tokens'], 900]);
  // The first one takes what the machine sets for it.
  const first = change(settings({ def, executor: null }), { agent: 'codex-cli' });
  assert.deepEqual([first.plan.changes, first.parts[0]?.params], [['who', 'model', 'attempts', 'minutes'], { ...other, model: 'm', maxTokens: null, maxAttempts: 2, callTimeoutSeconds: 100 }]);
  assert.deepEqual(change(settings(), { agent: 'none' }).parts[0]?.params, { projectId: 'prj_1', executor: 'none' });
  // The service takes from the page no place of a key but the one in force, so that the model API is offered only where it is used.
  const key = { ...claude, executor: 'model-api', billingSource: 'api_key:K', credential: 'env:K' } as unknown as ExecutorChoice;
  assert.deepEqual(change(settings({ executor: key }), { attempts: '4' }).parts[0]?.params, { ...kept, executor: 'model-api', billing: 'api_key:K', credential: 'env:K', maxAttempts: 4 });
  assert.ok(!change(settings({ def: key as unknown as Given['def'] }), {}).plan.agents.some((a) => a.connection.executor === 'model-api'));
  // One that is in force and cannot be asked now is not taken away by a field that is no longer shown.
  assert.deepEqual(change(settings({ connections: [] }), { attempts: '5' }).parts, []);
});

test("the planning's model is sent as it is kept, cleared with another AI, and Fable on a subscription is told before it is saved", () => {
  const given = settings({ executor: { ...claude, planningModel: 'opus' } });
  assert.deepEqual([given.executor && change(given, {}).plan.fields.planningModel, change(given, {}).plan.changes], ['opus', []]);
  assert.equal(change(given, { attempts: '5' }).parts[0]?.params.planningModel, 'opus');
  const other = change(given, { agent: 'codex-cli' });
  assert.deepEqual([other.plan.fields.planningModel, other.parts[0]?.params.planningModel, other.plan.changes], ['', undefined, ['who', 'planningModel']]);
  assert.equal(change(settings(), { planningModel: 'opus' }).parts[0]?.params.planningModel, 'opus');
  assert.equal(change(given, { planningModel: ' ' }).parts[0]?.params.planningModel, undefined);
  assert.deepEqual(change(settings(), { planningModel: 'two words' }).plan.wrong, ['planningModel']);
  assert.deepEqual(change(settings(), { planningModel: 'fable' }).plan.beyondPlan, ['planningModel']);
  assert.deepEqual(change(settings(), { model: 'claude-fable-5-2', planningModel: 'opus' }).plan.beyondPlan, ['model']);
  assert.deepEqual(change(settings({ executor: { ...claude, billingSource: 'api_key:K' }, connections: [connection('claude-code', 'ready', 'api_key:K')] }), { model: 'fable' }).plan.beyondPlan, []);
});

test('clear work for a lighter model is turned on and off, kept with other changes, and off again with another AI', () => {
  assert.deepEqual([change(settings(), {}).plan.switches.lighterWork, change(settings(), { lighterWork: false }).plan.changes], [false, []]);
  const on = change(settings(), { lighterWork: true });
  assert.deepEqual([on.plan.changes, on.parts.map((p) => [p.method, p.changes]), on.parts[0]?.params.lighterWork], [['lighterWork'], [['config.executor', ['lighterWork']]], true]);
  const given = settings({ executor: { ...claude, lighterWork: true } });
  assert.deepEqual([change(given, {}).plan.changes, change(given, { attempts: '5' }).parts[0]?.params.lighterWork], [[], true]);
  assert.equal('lighterWork' in (change(given, { lighterWork: false }).parts[0]?.params ?? {}), false);
  const other = change(given, { agent: 'codex-cli' });
  assert.deepEqual([other.plan.changes, 'lighterWork' in (other.parts[0]?.params ?? {})], [['who', 'lighterWork'], false]);
});

test('large work for a stronger model is turned on the same way, with what it can cost said before it is saved', () => {
  const on = change(settings(), { strongerWork: true });
  assert.deepEqual([on.plan.changes, on.parts.map((p) => [p.method, p.changes]), on.parts[0]?.params.strongerWork], [['strongerWork'], [['config.executor', ['strongerWork']]], true]);
  const given = settings({ executor: { ...claude, strongerWork: true } });
  assert.deepEqual([change(given, {}).plan.changes, change(given, { attempts: '5' }).parts[0]?.params.strongerWork], [[], true]);
  const other = change(given, { agent: 'codex-cli' });
  assert.deepEqual([other.plan.changes, 'strongerWork' in (other.parts[0]?.params ?? {})], [['who', 'strongerWork'], false]);
  // Fable comes in above Opus and above a model nothing names, and not above Sonnet.
  assert.deepEqual([{}, { model: 'opus' }, { model: 'sonnet' }].map((more) => change(settings(), { strongerWork: true, ...more }).plan.beyondPlan), [['strongerWork'], ['strongerWork'], []]);
  assert.deepEqual(change(settings(), {}).plan.beyondPlan, []);
  // A switch that does nothing says why.
  assert.deepEqual(change(settings(), { strongerWork: true, lighterWork: true, model: 'fable' }).plan.idle, { strongerWork: 'none_above' });
  assert.deepEqual(change(settings(), { strongerWork: true, lighterWork: true, model: 'sonnet' }).plan.idle, { lighterWork: 'none_below' });
  assert.deepEqual([change(settings(), { lighterWork: true, planningModel: 'opus' }).plan.idle, change(settings(), { model: 'fable' }).plan.idle], [{ lighterWork: 'unnamed' }, {}]);
});

test('another payer is agreed to by the owner only, and a field that cannot be is named', () => {
  const given = settings({ connections: [connection('claude-code', 'ready', 'subscription:pro')] });
  assert.equal(change(given, {}).plan.payerNow, 'subscription:pro');
  assert.deepEqual(change(given, { payer: 'subscription:pro' }).parts.map((p) => [p.changes, p.params.billing]), [[['payer'], 'subscription:pro']]);
  // Agreed to one, and it is another by now: nothing is agreed to.
  const again = change(given, { payer: 'subscription:team', model: 'opus' });
  assert.deepEqual([again.plan.changes, again.parts[0]?.params.billing], [['model'], 'subscription:max']);
  for (const [field, texts] of Object.entries({ model: ['two words', 'x'.repeat(101)], attempts: ['0', '1.5', '101', 'x'], minutes: ['0', '-1', '1441', 'x'] }))
    for (const text of texts) assert.deepEqual(change(settings(), { [field]: text }).plan.wrong, [field] as unknown[], `${field}: ${text}`);
});

test('a choice that is taken back is none, so that a setting a command changes meanwhile is not put back', () => {
  const given = settings({ policy: alone, saved: { ...files('AGENTS.md'), leftOut: ['README.md'] }, discovered: files('AGENTS.md', 'README.md') });
  const back: Changed = { ...NOTHING_CHANGED, docs: { 'AGENTS.md': true, 'README.md': false }, way: 'request:origin', service: 'github', program: 'gh', page: 'bun run dev', agent: 'claude-code', payer: 'subscription:max', model: '', attempts: '3', minutes: '30', alone: true };
  assert.deepEqual(settled(given, back), NOTHING_CHANGED);
  const real: Changed = { ...NOTHING_CHANGED, docs: { 'README.md': true }, way: 'branch', page: '', agent: 'codex-cli', attempts: '4', alone: false };
  assert.deepEqual(settled(given, real), real);
  // With results in the folder no page was asked about: an empty field turns down the one that is proposed with another way.
  assert.equal(settled(settings({ delivery: { way: 'directory' }, offer: { page: null } }), { ...NOTHING_CHANGED, way: 'branch', page: '' }).page, '');
});

test('how much on its own: each answer sends its rules, after the results they follow from, and a rules file of its own leaves no question', () => {
  assert.deepEqual(change(settings(), { alone: true }).parts, [{ method: 'policy.accept', changes: ['alone'], params: { projectId: 'prj_1', digest: 'd1', basic: true } }]);
  assert.equal(change(settings({ policy: alone }), { alone: false }).parts[0]?.params.digest, 'd2');
  assert.deepEqual(change(settings({ delivery: { way: 'directory' } }), { way: 'branch', alone: true, attempts: '4' }).parts.map((p) => p.method), ['project.init', 'config.executor', 'policy.accept']);
  assert.equal(change(settings({ delivery: { way: 'directory' }, policy: alone }), {}).plan.alone, null);
  const own = change(settings({ rules: false, policy: { file: { status: 'ok' }, accepted: { source: 'file', rules: {} }, upToDate: false } }), {}).plan;
  assert.deepEqual([own.alone, own.rulesFile], [null, { inForce: false }]);
});
