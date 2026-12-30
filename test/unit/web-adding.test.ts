// What the page that adds a project proposes, what it sends, and what it says of each command while the checks are tried.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ChecksTried, FoundCheck, MachineConnection, ProgramFound, TriedCheck } from '../../src/core/contracts.ts';
import type { AddingLook } from '../../src/core/page-views.ts';
import { executorSent, initCommand, initSent, isAnswered, NOTHING_PICKED, planOf, policySent, stepsTo, waysOf } from '../../src/web/adding/plan.ts';
import { checkRows, toLetOutside } from '../../src/web/adding/trying.ts';

const connection = (executor: MachineConnection['executor'], status: MachineConnection['status'], billingSource: string | null): MachineConnection => ({ executor, status, billingSource, program: executor, version: '1', detail: null });
const program = (name: 'gh' | 'glab', state: ProgramFound['state'], remote: string | null = 'origin'): ProgramFound => ({ name, remote, state, detail: null, login: `${name} auth login`, install: 'https://example.invalid' });
const github = { name: 'origin', host: 'github.com', path: 'owner/app', service: 'github' as const };
const unnamed = { name: 'own', host: 'git.company.example', path: 'owner/app', service: null };

function look(more: { offer?: Partial<NonNullable<AddingLook['preview']['offer']>>; connections?: MachineConnection[]; def?: AddingLook['machineDefault']; wall?: boolean; rules?: boolean } = {}): AddingLook {
  return {
    branches: ['feature/basket', 'main'],
    preview: {
      root: '/made-up/app',
      registered: false,
      projectId: null,
      discovered: { contextSources: [], skills: [] },
      skipped: [],
      saved: null,
      toSave: { contextSources: [{ path: 'AGENTS.md' }], skills: [{ name: 'review', path: 'skills/review/SKILL.md' }] },
      offer: { repository: { status: 'ok', mainLine: 'main' }, remotes: [github], delivery: null, page: null, pageFound: 'bun run dev', programs: [program('gh', 'ready')], ...more.offer },
    } as unknown as AddingLook['preview'],
    connections: more.connections ?? [connection('claude-code', 'ready', 'subscription:max'), connection('codex-cli', 'login_required', null), connection('model-api', 'ready', 'api_key:KEY')],
    machineDefault: more.def ?? null,
    wallInForce: more.wall ?? true,
    rules: more.rules === false ? null : { byItself: { digest: 'd1', rules: [] }, asking: { digest: 'd2', rules: [] } },
  } as unknown as AddingLook;
}

test('the first remote and its ready program are proposed, and what was found is sent as it stands', () => {
  const seen = look();
  const plan = planOf(seen, NOTHING_PICKED);
  assert.deepEqual(plan.ways.map((w) => w.key), ['request:origin', 'branch', 'directory']);
  assert.equal(plan.program?.used, 'gh');
  assert.deepEqual(initSent(seen, plan, NOTHING_PICKED), { cwd: '/made-up/app', path: '.', mode: 'accept', add: [], exclude: [], deliver: 'request', mainLine: 'main', remote: 'origin', service: 'github', makeRepository: false, page: 'bun run dev', with: 'gh' });
  assert.deepEqual(executorSent(seen, plan), { executor: 'claude-code', billing: 'subscription:max' });
  assert.deepEqual(policySent(seen, plan), { digest: 'd1', basic: true });
  assert.equal(plan.checks, true);
});

test('what the owner changed is what is sent: a document left out, plain git, no page, no AI, asking each time', () => {
  const seen = look();
  const picked = { ...NOTHING_PICKED, left: ['AGENTS.md'], added: ['docs/x.md'], program: 'git' as const, page: ' ', agent: 'none', alone: false };
  const plan = planOf(seen, picked);
  const sent = initSent(seen, plan, picked);
  assert.deepEqual([sent.add, sent.exclude, sent.with, sent.page], [['docs/x.md'], ['AGENTS.md'], 'git', 'none']);
  assert.equal(executorSent(seen, plan), null);
  assert.equal(policySent(seen, plan), null);
});

test('the branches to choose from are there wherever results have one of their own, also where the one found cannot be used', () => {
  assert.deepEqual(planOf(look(), NOTHING_PICKED).branches, ['feature/basket', 'main']);
  assert.deepEqual(planOf(look({ offer: { repository: { status: 'unusable', reason: 'The main line was not found.' }, remotes: [] } }), NOTHING_PICKED).branches, ['feature/basket', 'main']);
  assert.deepEqual(planOf(look(), { ...NOTHING_PICKED, way: 'directory' }).branches, []);
});

test('nothing is added while the chosen main line has no answer or cannot be used', () => {
  const [seen, unusable] = [look(), look({ offer: { repository: { status: 'unusable', reason: 'x' }, remotes: [] } })];
  const plan = planOf(seen, NOTHING_PICKED);
  assert.deepEqual([isAnswered(seen, null, plan), isAnswered(seen, 'main', plan)], [true, true]);
  // What is shown is of the branch before.
  assert.equal(isAnswered(null, 'gone', plan), false);
  assert.equal(isAnswered(unusable, 'old', planOf(unusable, NOTHING_PICKED)), false);
  // None was chosen: the project can be added as it is, as `vigivela init` does.
  assert.equal(isAnswered(unusable, null, planOf(unusable, NOTHING_PICKED)), true);
});

test('straight into the folder there is no page, no main line and no working by itself', () => {
  const picked = { ...NOTHING_PICKED, way: 'directory' };
  const seen = look();
  const sent = initSent(seen, planOf(seen, picked), picked);
  assert.deepEqual([sent.deliver, sent.mainLine, sent.remote, sent.page, sent.with], ['directory', null, null, null, null]);
  assert.equal(planOf(seen, picked).alone, null);
  assert.equal(planOf(look({ wall: false }), NOTHING_PICKED).alone, null);
  assert.equal(planOf(look({ rules: false }), NOTHING_PICKED).alone, null);
});

test('a folder without a repository or a commit offers to make one, and an unusable one offers nothing', () => {
  const made = look({ offer: { repository: { status: 'none' }, remotes: [], programs: [program('gh', 'missing', null), program('glab', 'login', null)] } });
  const plan = planOf(made, NOTHING_PICKED);
  assert.deepEqual(plan.ways.map((w) => w.key), ['make', 'directory']);
  assert.deepEqual(plan.programsToKnow.map((p) => p.name), ['gh', 'glab']);
  const sent = initSent(made, plan, NOTHING_PICKED);
  assert.deepEqual([sent.deliver, sent.makeRepository, sent.with], ['branch', true, null]);
  assert.deepEqual(waysOf({ repository: { status: 'unusable', reason: 'x' }, remotes: [], delivery: null, page: null, pageFound: null }), []);
});

test('a host whose service the address does not say is asked about, guessed by its name first', () => {
  const seen = look({ offer: { remotes: [unnamed], programs: [program('gh', 'login', 'own'), program('glab', 'ready', 'own')] } });
  const guessed = planOf(seen, NOTHING_PICKED);
  assert.deepEqual([guessed.asksService, guessed.service, guessed.program], ['git.company.example', 'other', null]);
  const said = { ...NOTHING_PICKED, service: 'gitlab' as const };
  assert.equal(initSent(seen, planOf(seen, said), said).with, 'glab');
  const hub = { ...NOTHING_PICKED, service: 'github' as const };
  assert.equal(initSent(seen, planOf(seen, hub), hub).with, null);
});

test('the machine’s default AI is proposed with what was set for it; one that is not logged in cannot be chosen and says how', () => {
  const def = { executor: 'model-api', model: 'm', billingSource: 'api_key:KEY', credential: 'env:KEY', budget: { maxAttempts: 2, maxTokens: null }, callTimeoutSeconds: 60 } as unknown as AddingLook['machineDefault'];
  const seen = look({ def });
  const plan = planOf(seen, { ...NOTHING_PICKED, agent: 'codex-cli' });
  assert.equal(plan.agent?.connection.executor, 'model-api');
  assert.deepEqual(executorSent(seen, plan), { executor: 'model-api', billing: 'api_key:KEY', model: 'm', credential: 'env:KEY', maxTokens: null, maxAttempts: 2, callTimeoutSeconds: 60 });
  assert.equal(executorSent({ ...seen, machineDefault: { ...(def as object), attemptsNamed: false } as never }, plan)?.maxAttempts, null, 'a number that was not named');
  assert.deepEqual(plan.agents.map((a) => [a.connection.executor, a.selectable, a.command]), [['claude-code', true, null], ['codex-cli', false, 'vigivela setup'], ['model-api', true, null]]);
  // Without a default the model API, which needs the place of a key, is not listed.
  assert.deepEqual(planOf(look(), NOTHING_PICKED).agents.map((a) => a.connection.executor), ['claude-code', 'codex-cli']);
});

test('the steps to a folder, and the command that adds it', () => {
  assert.deepEqual(stepsTo('/a/b').map((s) => s.path), ['/', '/a', '/a/b']);
  assert.equal(initCommand('/a/b-c'), 'vigivela init /a/b-c');
  assert.equal(initCommand("/a/it's here"), "vigivela init '/a/it'\\''s here'");
});

test('each command waits, runs, passed or did not pass; after the end what was left is not run', () => {
  const found = ['a', 'b', 'c'].map((name) => ({ name, run: [name] }) as FoundCheck);
  const state = (now: string | null, endedAt: string | null) => ({ now, endedAt, results: [{ name: 'a', passed: true } as TriedCheck] }) as ChecksTried;
  assert.deepEqual(checkRows(found, null).map((r) => r.state), ['waits', 'waits', 'waits']);
  assert.deepEqual(checkRows(found, state('b', null)).map((r) => r.state), ['passed', 'running', 'waits']);
  assert.deepEqual(checkRows(found, state(null, 't')).map((r) => r.state), ['passed', 'not', 'not']);
});

test('every end-to-end test that the yes covers is shown before it, those that wait last, and none that has the yes already', () => {
  const found = [
    { name: 'test', kind: 'test', turn: 1 },
    { name: 'e2e-smoke', kind: 'e2e', turn: 3 },
    { name: 'e2e', kind: 'e2e', turn: 1 },
    { name: 'web-e2e', kind: 'e2e', turn: 1, outside: true },
  ] as FoundCheck[];
  assert.deepEqual(toLetOutside(found).map((c) => c.name), ['e2e', 'e2e-smoke']);
  assert.deepEqual(toLetOutside(found.slice(0, 1)), []);
});
