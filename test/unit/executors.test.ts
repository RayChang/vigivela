// The service's choice of adapter for a project (`ExecutorRegistry.source`):
// one adapter per project, kept while the project's choice and root are the
// same, and the root a role call reads the key with is the project's own.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { newProjectId, type ProjectId } from '../../src/core/ids.ts';
import type { ExecutorAdapter } from '../../src/executor/adapter.ts';
import type { ArbitrateRequest } from '../../src/executor/roles.ts';
import { NO_CHANGE } from '../../src/project/policy-file.ts';
import { MODEL_API } from '../../src/executor/model-api.ts';
import { choiceView, ExecutorRegistry } from '../../src/service/executors.ts';
import type { CodexAccount } from '../../src/service/codex-account.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { insertExecutorChoice, latestExecutorChoice } from '../../src/store/executors.ts';
import { insertProject } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { CREDENTIAL, startFakeModel, STORED_KEY, type FakeModel } from '../helpers/model.ts';

afterEach(cleanup);

const AT = '2026-12-14T00:00:00.000Z';
const DECISION = { kind: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: 'It serves the request.' };

interface Rig {
  db: Database;
  model: FakeModel;
  registry: ExecutorRegistry;
  projectId: ProjectId;
  // What the credential reader was asked: the reference and the root.
  keyReads: { reference: string; root: string }[];
  choose: (choiceId: string, planningModel?: string, lighterWork?: true, strongerWork?: true) => void;
}

async function rig(use: (rig: Rig) => Promise<void>): Promise<void> {
  const dir = await makeTempDir('vgv-executors-');
  const db = openDatabase(join(dir, 'test.db'));
  const model = startFakeModel();
  try {
    model.answerWith(() => ({ answer: DECISION }));
    const keyReads: Rig['keyReads'] = [];
    const registry = new ExecutorRegistry(
      db,
      null,
      async () => {
        throw new Error('The coding agent is not probed by these tests.');
      },
      async (reference, root) => {
        keyReads.push({ reference, root });
        return STORED_KEY;
      },
      { VIGIVELA_MODEL_API_URL: model.url, PATH: process.env.PATH },
    );
    const projectId = newProjectId();
    insertProject(db, projectId, '/first/root', AT);
    const choose = (choiceId: string, planningModel?: string, lighterWork?: true, strongerWork?: true): void =>
      insertExecutorChoice(db, {
        choiceId,
        projectId,
        executor: MODEL_API,
        settings: { model: null, ...(planningModel === undefined ? {} : { planningModel }), ...(lighterWork ? { lighterWork } : {}), ...(strongerWork ? { strongerWork } : {}), credential: CREDENTIAL, billingSource: `api_key:${CREDENTIAL}@${model.host}`, budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 30 },
        chosenBy: 'person:test',
        chosenAt: AT,
      });
    choose('exc_1');
    await use({ db, model, registry, projectId, keyReads, choose });
  } finally {
    await model.stop();
    db.close();
  }
}

// The arbiter is asked once, and what it needs from its caller is a place to report usage.
const REQUEST: ArbitrateRequest = {
  purpose: 'arbitrate',
  projectId: 'prj_1',
  orderId: 'ord_1',
  revision: 1,
  call: 1,
  roleCallId: 'rcl_1',
  gate: 'change',
  originalRequest: 'Please add a changelog entry for the release.',
  rules: { policyDigest: 'sha256:policy', change: { ...NO_CHANGE, widenWithin: ['docs'] }, ceilings: null },
  agreement: { deliverables: ['docs/changelog.md'], criteria: [], budget: null },
  change: { pathsAdded: ['docs/notes.md'], criteriaAdded: [], budget: null },
  facts: { leftOut: [], failedCriteria: [], addedPathsNamed: [], knownTokens: 0, attempts: 0, widenings: 0, requests: 0 },
};
const arbitrate = async (adapter: ExecutorAdapter | null): Promise<string> => {
  assert.ok(adapter?.arbitrate, 'the model API adapter plays the arbiter');
  const answer = await adapter.arbitrate(REQUEST, { reportUsage: () => {}, spawn: async () => { throw new Error('not used'); } }, new AbortController().signal);
  return answer.kind;
};

test('asked twice for the same project with the same choice, the service gives the same adapter', async () => {
  await rig(async ({ registry, projectId }) => {
    const first = registry.source(projectId);
    assert.ok(first);
    assert.equal(registry.source(projectId), first);
  });
});

test('the planning is asked of the model named for it; a choice stored without one has none', async () => {
  await rig(async ({ db, model, registry, projectId, choose }) => {
    // As every choice was stored before there was a model for the planning.
    assert.equal(registry.source(projectId)?.planner?.(), null);
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.planningModel, null);
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.lighterWork, false);
    assert.equal(await registry.source(projectId)?.lighter?.([]), null);
    choose('exc_2', 'claude-fable-5-2');
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.planningModel, 'claude-fable-5-2');
    const usual = registry.source(projectId);
    const planner = usual?.planner?.() ?? null;
    assert.deepEqual([planner?.model, planner?.planner?.()], ['claude-fable-5-2', null]);
    assert.equal(await arbitrate(planner), 'decision');
    assert.equal(await arbitrate(usual), 'decision');
    assert.deepEqual(model.requests.map((r) => (r.body as { model: string }).model), ['claude-fable-5-2', usual?.model]);
    // The model for clear work, where the owner allows it: one tier below the one that works.
    choose('exc_3', undefined, true);
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.lighterWork, true);
    const lighter = await registry.source(projectId)?.lighter?.([]);
    assert.match(lighter?.model ?? '', /sonnet/);
    assert.equal(await lighter?.lighter?.([]), null);
    // And the stronger one, one tier above, which above the model API's default is Fable.
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.strongerWork, false);
    assert.equal(await registry.source(projectId)?.stronger?.([]), null);
    choose('exc_4', undefined, undefined, true);
    assert.equal(choiceView(latestExecutorChoice(db, projectId))?.strongerWork, true);
    const stronger = await registry.source(projectId)?.stronger?.([]);
    assert.match(stronger?.model ?? '', /fable/);
    assert.equal(await stronger?.stronger?.([]), null);
  });
});

test('a role call of the adapter reads the key with the root of the project it was made for', async () => {
  await rig(async ({ registry, projectId, keyReads }) => {
    const adapter = registry.source(projectId);
    assert.ok(adapter);
    assert.equal(await arbitrate(adapter), 'decision');
    assert.deepEqual(keyReads, [{ reference: CREDENTIAL, root: '/first/root' }]);
  });
});

test('a new choice of executor, even of the same executor with the same settings, gives another adapter', async () => {
  await rig(async ({ registry, projectId, choose }) => {
    const before = registry.source(projectId);
    assert.ok(before);
    choose('exc_2');
    const after = registry.source(projectId);
    assert.ok(after);
    assert.notEqual(after, before);
    assert.equal(registry.source(projectId), after);
  });
});

test('a model API choice of a project that is not registered gives no adapter: the database allows no such choice, so there is nothing to give it for', async () => {
  await rig(async ({ db, registry, model }) => {
    const stranger = newProjectId();
    assert.equal(registry.source(stranger), null, 'no choice, no adapter');
    // A choice cannot exist without its project: project_executor_choices.project_id REFERENCES projects
    // (src/store/migrations.ts:495) and the connection turns foreign keys on (src/store/database.ts:18),
    // so the case the service guards against with `root === null` cannot be set up through the store.
    assert.throws(
      () =>
        insertExecutorChoice(db, {
          choiceId: 'exc_stranger',
          projectId: stranger,
          executor: MODEL_API,
          settings: { model: null, credential: CREDENTIAL, billingSource: `api_key:${CREDENTIAL}@${model.host}`, budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 30 },
          chosenBy: 'person:test',
          chosenAt: AT,
        }),
      /FOREIGN KEY constraint failed/,
    );
    assert.equal(registry.source(stranger), null);
  });
});

test('while the release gate is open, Codex is reported with its reason even when it cannot be used; while it is closed, not at all', async () => {
  const dir = await makeTempDir('vgv-executors-codex-');
  const db = openDatabase(join(dir, 'test.db'));
  try {
    const reason = 'Codex CLI (the program "codex") is not on the PATH of the service.';
    const account = (closed: boolean) => ({
      enabled: false,
      closed,
      async look() { return { status: 'unavailable' as const, program: null, version: null, billingSource: null, detail: reason }; },
    // A stand-in with only what the registry reads of an account; the class itself needs a service around it.
    }) as unknown as CodexAccount;
    const registry = (codex: CodexAccount) => new ExecutorRegistry(db, null,
      async () => ({ status: 'not_installed', program: null, version: null, billingSource: null, detail: 'not used' }),
      async () => { throw new Error('No key is read by this test.'); }, {}, codex);
    const open = await registry(account(false)).connections(null);
    assert.equal(open.codex?.status, 'unavailable');
    assert.equal(open.codex?.detail, reason, 'the reason reaches doctor and the choice of executor');
    assert.ok(open.list.some(connection => connection.executor === 'codex-cli'));
    const closed = await registry(account(true)).connections(null);
    assert.equal(closed.codex, undefined, 'a version without Codex says nothing of it');
    assert.ok(!closed.list.some(connection => connection.executor === 'codex-cli'));
  } finally {
    db.close();
  }
});
