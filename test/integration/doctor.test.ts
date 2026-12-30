// `vigivela doctor`: what stands in the way of an order, read-only, with one
// thing to do for everything that is not ok. The programs and services of the
// drills are stand-ins: no network, key, login or real home.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { SCHEMA_VERSION, type DoctorView } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { resolvePaths } from '../../src/core/paths.ts';
import { PROTOCOL_VERSION, type LoginShowResult } from '../../src/core/protocol.ts';
import { FINDINGS_ZH } from '../../src/web/words.ts';
import { BILLING, setupClaude, SUBSCRIPTION } from '../helpers/claude.ts';
import { addCleanup, cleanup, makeProject, makeSandbox, runCli, startService, type CliResult, type Sandbox } from '../helpers/harness.ts';
import { CREDENTIAL, scripted, setupModel, STORED_KEY } from '../helpers/model.ts';
import { serviceRpc } from '../helpers/orders.ts';
import { acceptChecks, acceptPolicy, checksFile, script, setup, writeFiles } from '../helpers/orders.ts';
import { MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const GREETING = { match: 'greeting', intake: [], execute: [] };
const CHECKS = ['service', 'wall', 'executor', 'notice', 'dashboard', 'project', 'project_executor', 'checks', 'policy'];

const doctor = (sb: Sandbox, cwd: string, extra: string[] = []): Promise<CliResult> => runCli(sb, cwd, ['doctor', ...extra]);

async function view(sb: Sandbox, cwd: string): Promise<{ code: number | null; view: DoctorView }> {
  const result = await doctor(sb, cwd, ['--json']);
  return { code: result.code, view: result.json<DoctorView>() };
}

const find = (v: DoctorView, check: string, subject?: string) => v.findings.find((f) => f.check === check && (subject === undefined || f.subject === subject));

test('a machine with a wall and a signed-in agent is ready outside a project, and doctor names how to start one', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });
  const { code, view: v } = await view(d.sb, d.sb.base);
  assert.equal(code, EXIT.ok);
  assert.equal(v.ready, true);
  assert.equal(v.projectId, null);
  assert.equal(find(v, 'service')?.level, 'ok');
  assert.equal(find(v, 'executor', 'claude-code')?.level, 'ok');
  assert.match(find(v, 'executor', 'claude-code')?.summary ?? '', /subscription:max/);
  const api = find(v, 'executor', 'model-api');
  assert.equal(api?.level, 'attention');
  assert.match(api?.summary ?? '', /needs a key/);
  assert.match(api?.remedy ?? '', /vigivela config executor model-api --credential <store>:<name>/);
  assert.equal(v.findings.some((f) => ['project', 'project_executor', 'checks', 'policy'].includes(f.check)), false);

  const text = await doctor(d.sb, d.sb.base);
  assert.equal(text.code, EXIT.ok);
  const lines = text.stdout.trimEnd().split('\n');
  assert.match(lines.at(-2) ?? '', /^Ready: orders can run\.$/);
  assert.equal(lines.at(-1), 'In a project: vigivela init');
  assert.match(lines[0] ?? '', /^ok {9}The service runs/);
});

test('a project whose tests could not run when they were tried is not ready, and doctor says why; one whose tests ran and failed is', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const { projectId } = (await view(d.sb, d.project)).view;
  const keep = (tryId: string, why: string, name = 'test', passed = false): void => {
    const db = new Database(d.sb.dbPath);
    const result = { name, kind: 'test', run: ['bun', 'test'], from: ['ci.yml'], turn: 1, passed, writes: false, seconds: 1, tests: null, failed: passed ? null : { why, say: 'The program "tool" is not installed.', tail: ['tool: not found'] } };
    db.query('INSERT INTO project_check_tries (try_id, project_id, started_at, ended_at, problem, results) VALUES (?, ?, ?, ?, NULL, ?)').run(tryId, projectId, '2026-12-30T10:00:00.000Z', '2026-12-30T10:05:00.000Z', JSON.stringify([result]));
    db.close();
  };
  keep('try_1', 'program');
  const not = await view(d.sb, d.project);
  assert.deepEqual([not.code === EXIT.ok, not.view.ready, find(not.view, 'checks')?.level], [false, false, 'problem']);
  assert.match(find(not.view, 'checks')?.summary ?? '', /tests cannot run here.*test: The program "tool" is not installed\./);
  assert.match(find(not.view, 'checks')?.remedy ?? '', /vigivela checks find/);
  // What is wrong lies in the project then, and an order can put it right.
  keep('try_2', 'project');
  const fail = await view(d.sb, d.project);
  assert.deepEqual([fail.view.ready, find(fail.view, 'checks')?.level], [true, 'attention']);
  assert.match(find(fail.view, 'checks')?.summary ?? '', /tests did not pass here/);
  keep('try_3', '', 'test', true);
  assert.equal((await view(d.sb, d.project)).view.ready, true);
});

test('a directory that is in no registered project is not an error', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const other = await makeProject(d.sb, 'elsewhere');
  const { code, view: v } = await view(d.sb, other);
  assert.equal(code, EXIT.ok);
  assert.equal(v.projectId, null);
  assert.equal(find(v, 'project'), undefined);
});

test('a project whose chosen agent works is ready; checks and policy not accepted are attention with their commands', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.ok);
  assert.equal(v.ready, true);
  assert.match(v.projectId ?? '', /^prj_/);
  assert.equal(find(v, 'project')?.level, 'ok');
  assert.equal(find(v, 'project_executor')?.level, 'ok');
  assert.match(find(v, 'project_executor')?.summary ?? '', new RegExp(BILLING));
  assert.equal(find(v, 'checks')?.level, 'attention');
  assert.match(find(v, 'checks')?.remedy ?? '', /vigivela checks/);
  assert.equal(find(v, 'policy')?.level, 'attention');
  assert.match(find(v, 'policy')?.remedy ?? '', /vigivela policy/);
  const text = await doctor(d.sb, d.project);
  assert.match(text.stdout, /^Ready: orders can run\.$/m);
  assert.doesNotMatch(text.stdout, /In a project: vigivela init/);
});

test('a project without an executor is not ready, and doctor says which command chooses one', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.failure);
  assert.equal(v.ready, false);
  const f = find(v, 'project_executor');
  assert.equal(f?.level, 'problem');
  assert.match(f?.remedy ?? '', /vigivela config executor <name>/);
  const text = await doctor(d.sb, d.project);
  assert.match(text.stdout, /^Not ready: put the problems above right first\.$/m);
});

test('when the payer changed since the choice, the project is not ready and the remedy names the new payer', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  await d.fake.set({ auth: { ...SUBSCRIPTION, subscriptionType: 'pro' }, scenarios: [GREETING] });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.failure);
  const f = find(v, 'project_executor');
  assert.equal(f?.level, 'problem');
  assert.match(f?.summary ?? '', /subscription:pro/);
  assert.match(f?.summary ?? '', /subscription:max/);
  assert.match(f?.remedy ?? '', /--billing subscription:pro/);
});

test('an agent that is logged out is not ready, and the remedy is Vigivela\'s own sign-in', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  await d.fake.set({ auth: { loggedIn: false }, scenarios: [GREETING] });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.failure);
  assert.equal(find(v, 'project_executor')?.level, 'problem');
  assert.match(find(v, 'project_executor')?.remedy ?? '', /vigivela login/);
  assert.doesNotMatch(find(v, 'project_executor')?.remedy ?? '', /as that user|\(\/login\)/);
  assert.equal(find(v, 'executor', 'claude-code')?.level, 'attention');
  // Outside the project the same machine has no agent to work with at all.
  const outside = await view(d.sb, d.sb.base);
  assert.equal(outside.code, EXIT.failure);
  assert.equal(outside.view.ready, false);
  assert.equal(find(outside.view, 'executor', 'claude-code')?.level, 'problem');
});

test('a model API whose key cannot be read shows the reference and never the value', async () => {
  const d = await setupModel(scripted([]));
  const ready = await doctor(d.sb, d.project, ['--json']);
  assert.equal(ready.code, EXIT.ok, ready.stdout);
  assert.equal(ready.json<DoctorView>().ready, true);
  assert.equal(`${ready.stdout}${ready.stderr}`.includes(STORED_KEY), false);

  await d.store.set('test-key', null);
  const broken = await doctor(d.sb, d.project, ['--json']);
  assert.equal(broken.code, EXIT.failure);
  const v = broken.json<DoctorView>();
  assert.equal(find(v, 'project_executor')?.level, 'problem');
  assert.equal(find(v, 'executor', 'model-api')?.level, 'attention');
  assert.match(find(v, 'executor', 'model-api')?.summary ?? '', /has a key reference whose key cannot be read/, 'a key is named: this is not "needs a key"');
  assert.match(broken.stdout, new RegExp(CREDENTIAL));
  assert.equal(broken.stdout.includes(STORED_KEY), false);
  const text = await doctor(d.sb, d.project);
  assert.match(text.stdout, new RegExp(CREDENTIAL));
  assert.equal(text.stdout.includes(STORED_KEY), false);
  assert.equal(text.stdout.includes(d.sb.base), false);
});

test('without a wall that can be set up orders cannot run, and the remedy is to install what is missing, never to turn the wall off', async () => {
  const sb = await makeSandbox();
  const bin = join(sb.base, 'bin');
  await mkdir(bin);
  for (const tool of ['sh', 'ps']) symlinkSync(`/bin/${tool}`, join(bin, tool));
  sb.env.PATH = bin;
  if (MAC) sb.env.VIGIVELA_WALL = 'bwrap';
  await startService(sb);
  const result = await doctor(sb, sb.base, ['--json']);
  assert.equal(result.code, EXIT.failure);
  const v = result.json<DoctorView>();
  assert.equal(v.ready, false);
  const wall = find(v, 'wall');
  assert.equal(wall?.level, 'problem');
  assert.match(wall?.summary ?? '', MAC ? /bubblewrap wall is built for Linux/ : /is not installed/);
  assert.match(wall?.remedy ?? '', MAC ? /VIGIVELA_WALL=srt/ : /^Install /);
  for (const f of v.findings) assert.doesNotMatch(f.remedy ?? '', /VIGIVELA_WALL=off/);
  const text = await doctor(sb, sb.base);
  assert.doesNotMatch(text.stdout, /VIGIVELA_WALL=off/);
});

test('a project on the model API is not ready either when no wall can be set up, though its executor is', async () => {
  const d = await setupModel(scripted([]));
  await d.service.stop();
  // A bubblewrap that does not work, named by the owner; on a Mac there is none to work.
  const bin = join(d.sb.base, 'no-wall');
  mkdirSync(bin);
  writeFileSync(join(bin, 'bwrap'), '#!/bin/sh\necho "bwrap: no permission" >&2\nexit 1\n', { mode: 0o755 });
  d.sb.env.PATH = `${bin}:${d.sb.env.PATH ?? ''}`;
  d.sb.env.VIGIVELA_WALL = 'bwrap';
  d.service = await startService(d.sb);
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(find(v, 'wall')?.level, 'problem');
  assert.match(find(v, 'wall')?.summary ?? '', /starts no coding agent, no check and no comparison/);
  assert.equal(find(v, 'project_executor')?.level, 'ok');
  assert.equal(v.ready, false);
  assert.equal(code, EXIT.failure);
});

test('a wall that its owner turned off is attention: every gate is a person\'s', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.ok);
  const wall = find(v, 'wall');
  assert.equal(wall?.level, 'attention');
  assert.match(wall?.summary ?? '', /turned off/);
  assert.match(wall?.remedy ?? '', /without VIGIVELA_WALL=off/);
});

test('a service with the scripted test executor works every project, and doctor says so', async () => {
  const d = await setup(script([]), {}, 'project', { VIGIVELA_WALL: 'off' });
  const { code, view: v } = await view(d.sb, d.project);
  assert.equal(code, EXIT.ok);
  assert.match(find(v, 'project_executor')?.summary ?? '', /test executor "scripted"/);
  const outside = await view(d.sb, d.sb.base);
  assert.equal(outside.view.ready, true);
  assert.match(find(outside.view, 'executor', 'claude-code')?.summary ?? '', /test executor/);
});

test('the --json record: every field, the levels, and a remedy exactly where the level is not ok', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });
  for (const cwd of [d.project, d.sb.base]) {
    const result = await doctor(d.sb, cwd, ['--json']);
    const v = result.json<DoctorView>();
    assert.deepEqual(Object.keys(v).sort(), ['findings', 'projectId', 'ready', 'schemaVersion']);
    assert.equal(v.schemaVersion, SCHEMA_VERSION);
    assert.equal(typeof v.ready, 'boolean');
    assert.equal(cwd === d.project, v.projectId !== null);
    assert.ok(v.findings.length > 0);
    for (const f of v.findings) {
      // What is said of the machine has a name and its facts, which the page says in the owner's language.
      const ofProject = ['project', 'project_executor', 'checks', 'policy'].includes(f.check);
      assert.deepEqual(Object.keys(f).sort(), ofProject ? ['check', 'level', 'remedy', 'subject', 'summary'] : ['check', 'code', 'facts', 'level', 'remedy', 'subject', 'summary']);
      if (f.code) assert.doesNotMatch(FINDINGS_ZH[f.code](f.facts ?? {}, () => 'now'), /undefined|null/, f.code);
      assert.ok(CHECKS.includes(f.check), f.check);
      assert.ok(['ok', 'attention', 'problem'].includes(f.level), f.level);
      assert.ok(f.subject === null || typeof f.subject === 'string');
      assert.ok(f.summary.length > 0);
      assert.equal(f.remedy === null, f.level === 'ok', JSON.stringify(f));
      assert.ok(f.remedy === null || f.remedy.length > 0);
    }
    assert.equal(result.code, v.ready ? EXIT.ok : EXIT.failure);
  }
});

function snapshot(sb: Sandbox, project: string): { rows: Record<string, unknown[]>; files: Record<string, string> } {
  const db = new Database(sb.dbPath, { readonly: true });
  const rows: Record<string, unknown[]> = {};
  try {
    for (const { name } of db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      rows[name] = db.query(`SELECT * FROM "${name}"`).all();
    }
  } finally {
    db.close();
  }
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files[path.slice(project.length)] = `${statSync(path).mtimeMs}:${readFileSync(path, 'utf8')}`;
    }
  };
  walk(project);
  return { rows, files };
}

test('doctor changes no row and no file of the project, with the service already running', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, { 'notes.md': '# notes\n', '.vigivela/checks.json': '{"schemaVersion":1,"checks":[]}\n' });
  await writeFiles(d.project, { 'src/a.txt': 'a\n' });
  const before = snapshot(d.sb, d.project);
  assert.ok(Object.keys(before.files).length > 0);
  for (const args of [[], ['--json']]) await doctor(d.sb, d.project, args);
  await doctor(d.sb, d.sb.base);
  assert.deepEqual(snapshot(d.sb, d.project), before);
});

test('who pays for the model API is shown as it was agreed to, the address it is called at included', async () => {
  const d = await setupModel(scripted([]));
  const v = (await view(d.sb, d.project)).view;
  for (const f of [find(v, 'executor', 'model-api'), find(v, 'project_executor')]) assert.ok(f?.summary.includes(d.billing), `${f?.summary} names ${d.billing}`);
});

test('what is accepted and unchanged is ok, and what changed since says so', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  assert.match(find((await view(d.sb, d.project)).view, 'checks')?.remedy ?? '', /Nothing in the project looks like one of its checks yet: .* Or describe some in \.vigivela\/checks\.json/, 'there is no file to look at yet');
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'unit', expected: 'The tests pass.', run: ['true'] }]) });
  assert.doesNotMatch(find((await view(d.sb, d.project)).view, 'checks')?.remedy ?? '', /describe them/);
  await acceptChecks(d);
  await acceptPolicy(d, {});
  const accepted = (await view(d.sb, d.project)).view;
  for (const check of ['checks', 'policy']) assert.equal(find(accepted, check)?.level, 'ok', check);
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'unit', expected: 'All tests pass.', run: ['true'] }]) });
  const changed = await view(d.sb, d.project);
  assert.equal(find(changed.view, 'checks')?.level, 'attention');
  assert.match(find(changed.view, 'checks')?.summary ?? '', /changed since it was accepted/);
  assert.equal(changed.code, EXIT.ok, 'the accepted copy is still in force');
});

// A stand-in for the service of another version, on the socket the client looks at: it speaks this protocol, a line of
// JSON each way, one request a connection.
function otherService(sb: Sandbox, answers: (method: string) => { status: number; body: unknown }): void {
  const { socketPath } = resolvePaths(sb.env);
  const health = { service: 'vigivela', protocolVersion: PROTOCOL_VERSION, version: '0.0.9', pid: process.pid, stateDir: sb.stateDir, socketPath, startedAt: new Date().toISOString(), containment: { mode: 'off', detail: null } };
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
  const server = Bun.listen<{ text: string }>({
    unix: socketPath,
    socket: {
      open: (socket) => void (socket.data = { text: '' }),
      data(socket, chunk) {
        socket.data.text += chunk.toString('utf8');
        const end = socket.data.text.indexOf('\n');
        if (end < 0) return;
        const method = (JSON.parse(socket.data.text.slice(0, end)) as { method: string }).method;
        const { status, body } = method === 'health' ? { status: 200, body: health } : answers(method);
        socket.end(`${JSON.stringify(status === 200 ? { ok: true, result: body } : { ok: false, error: (body as { error: unknown }).error })}\n`);
      },
    },
  });
  addCleanup(async () => void server.stop(true));
}

test('a service of another version is named with what to do, whether it knows the checks or not', async () => {
  const old = await makeSandbox();
  otherService(old, (method) => ({ status: 400, body: { schemaVersion: SCHEMA_VERSION, error: { code: 'invalid_request', message: `Unknown method "${method}".` } } }));
  const unknown = await view(old, old.base);
  assert.equal(unknown.code, EXIT.failure);
  assert.equal(unknown.view.ready, false);
  assert.equal(unknown.view.findings.length, 1);
  assert.match(unknown.view.findings[0]?.summary ?? '', /another version \(0\.0\.9\).*does not know these checks/);
  assert.match(unknown.view.findings[0]?.remedy ?? '', /vigivela service stop/);

  const near = await makeSandbox();
  const wall = { check: 'wall', subject: null, level: 'ok', summary: 'The wall is in force (sandbox runtime).', remedy: null };
  otherService(near, () => ({ status: 200, body: { schemaVersion: SCHEMA_VERSION, ready: true, projectId: null, findings: [{ ...wall, check: 'service', summary: 'The service runs (version 0.0.9).' }, wall] } }));
  const known = await view(near, near.base);
  assert.equal(known.code, EXIT.ok);
  assert.equal(find(known.view, 'service')?.level, 'attention');
  assert.doesNotMatch(find(known.view, 'service')?.summary ?? '', /does not know/);
  assert.deepEqual(find(known.view, 'wall'), wall);
});

test('with no service and autostart off, doctor exits 5', async () => {
  const sb = await makeSandbox();
  const result = await doctor(sb, sb.base);
  assert.equal(result.code, EXIT.serviceUnavailable);
  const json = await doctor(sb, sb.base, ['--json']);
  assert.equal(json.code, EXIT.serviceUnavailable);
});

// --- Claude Code on a subscription: the credits note, Vigivela's own login, the hold, and the `ant` sign-in ---

const ownLogin = (sb: Sandbox): string => join(sb.base, 'vigivela-claude', 'login');

// The made-up login of the stand-in, where Vigivela keeps its own.
function putLogin(sb: Sandbox): void {
  const dir = ownLogin(sb);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.credentials.json'), '{"fake":true,"marker":"made-up","freshUntil":null,"ended":false}\n');
}

const names = (text: string, sb: Sandbox): boolean => text.includes(sb.base) || text.includes(sb.stateDir);

test('(13) Claude Code on a subscription: doctor adds the note about usage credits, in a project and outside one, and none where a key pays', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  for (const cwd of [d.sb.base, d.project]) {
    const { view: v } = await view(d.sb, cwd);
    const note = find(v, 'executor', 'claude-code-credits');
    assert.equal(note?.level, 'attention', cwd);
    assert.match(note?.summary ?? '', /paid for by a subscription\. If the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when\./);
    assert.match(note?.remedy ?? '', /Turn the credits off, or give them a monthly limit, at claude\.ai\./);
  }
  const text = await doctor(d.sb, d.project);
  assert.match(text.stdout, /usage credits turned on/);
  // Paid for by a key: no such note.
  await d.fake.set({ auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }, scenarios: [GREETING] });
  const keyed = await view(d.sb, d.sb.base);
  assert.equal(find(keyed.view, 'executor', 'claude-code-credits'), undefined);
});

const TOKENS = { lifetimeMs: 3_600_000 };

test.each([['srt' as const], ['off' as const]])('(13) with the wall %s and no login of Vigivela\'s own, doctor says so and points to setup, naming no directory; with the login it says nothing', async (wall) => {
  const d = await setupClaude({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [GREETING] }, {}, { wall, choose: false });
  const missing = await doctor(d.sb, d.sb.base, ['--json']);
  const v = missing.json<DoctorView>();
  const f = find(v, 'executor', 'claude-code-login');
  assert.equal(f?.level, 'problem');
  assert.match(f?.summary ?? '', /Vigivela has no login of its own for Claude Code yet\./);
  assert.match(f?.remedy ?? '', /vigivela login/);
  assert.equal(v.ready, false);
  assert.equal(names(missing.stdout, d.sb), false, 'no directory of the machine is named');
  assert.equal(names((await doctor(d.sb, d.sb.base)).stdout, d.sb), false);

  putLogin(d.sb);
  const there = (await view(d.sb, d.sb.base)).view;
  assert.equal(find(there, 'executor', 'claude-code-login'), undefined);
  assert.equal(there.ready, true);
});

test('(13) a place for the login that fails its check: doctor gives the check\'s reason and points to setup, naming no directory', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { wall: 'srt', choose: false, env: { VIGIVELA_CLAUDE_LOGIN_DIR: 'relative/login' } });
  const result = await doctor(d.sb, d.sb.base, ['--json']);
  const f = find(result.json<DoctorView>(), 'executor', 'claude-code-login');
  assert.equal(f?.level, 'problem');
  assert.match(f?.summary ?? '', /The directory for the login is not an absolute path\./);
  assert.match(f?.remedy ?? '', /vigivela login/);
  assert.equal(names(result.stdout, d.sb), false);
  assert.equal(result.stdout.includes('relative/login'), false, 'the variable\'s value is not repeated');
});

test('(13) with the wall off and an entry in the `ant` sign-in\'s directory, doctor names it for attention, in a project and outside one; with the wall on, or the directory empty or missing, it says nothing', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const credentials = join(d.sb.env.HOME ?? '', '.config', 'anthropic', 'credentials');
  const ant = (v: DoctorView) => find(v, 'wall', 'ant-sign-in');
  // Missing, then empty: nothing.
  assert.equal(ant((await view(d.sb, d.sb.base)).view), undefined);
  mkdirSync(credentials, { recursive: true });
  assert.equal(ant((await view(d.sb, d.sb.base)).view), undefined);
  // An entry, which nothing may open.
  writeFileSync(join(credentials, 'default.json'), '{"made-up":"not a sign-in"}\n', { mode: 0o000 });
  for (const cwd of [d.sb.base, d.project]) {
    const f = ant((await view(d.sb, cwd)).view);
    assert.equal(f?.level, 'attention', cwd);
    assert.match(f?.summary ?? '', /The wall is off and the "ant" command line holds a sign-in/);
    assert.match(f?.remedy ?? '', /ant auth logout.*keep the wall on/);
    assert.equal(names(JSON.stringify(f), d.sb), false);
  }
  // With the wall on: nothing.
  const on = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { wall: 'srt', choose: false });
  const onCredentials = join(on.sb.env.HOME ?? '', '.config', 'anthropic', 'credentials');
  mkdirSync(onCredentials, { recursive: true });
  writeFileSync(join(onCredentials, 'default.json'), '{}\n');
  assert.equal(ant((await view(on.sb, on.sb.base)).view), undefined);
});

test('(9, 13) while a hold stands, doctor names the order, says a renewal reached a model, names both ways to lift it and no directory', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { wall: 'srt', choose: false });
  putLogin(d.sb);
  assert.equal(find((await view(d.sb, d.sb.base)).view, 'executor', 'claude-code-login-hold'), undefined);
  const db = new Database(d.sb.dbPath);
  try {
    db.run("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_made_up_1', 'set', '2026-12-17T10:00:00.000Z', ?)", [JSON.stringify({ orderId: 'ord_made_up_order', attemptId: null, tryoutId: null, usage: [] })]);
  } finally {
    db.close();
  }
  const held = await doctor(d.sb, d.sb.base, ['--json']);
  const f = find(held.json<DoctorView>(), 'executor', 'claude-code-login-hold');
  assert.equal(f?.level, 'problem');
  assert.match(f?.summary ?? '', /A renewal of Claude Code's login reached a model \(set in order ord_made_up_order\)/);
  assert.match(f?.remedy ?? '', /vigivela retry/);
  assert.match(f?.remedy ?? '', /try-out in "vigivela setup"/);
  assert.equal(held.json<DoctorView>().ready, false);
  assert.equal(names(held.stdout, d.sb), false);
  // A try-out names itself instead.
  const again = new Database(d.sb.dbPath);
  try {
    again.run("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_made_up_2', 'lift', '2026-12-17T10:01:00.000Z', ?)", [JSON.stringify({ person: 'p', orderId: null, tryoutId: null })]);
    assert.equal(find((await view(d.sb, d.sb.base)).view, 'executor', 'claude-code-login-hold'), undefined, 'a lifted hold shows no more');
    again.run("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_made_up_3', 'set', '2026-12-17T10:02:00.000Z', ?)", [JSON.stringify({ orderId: null, attemptId: null, tryoutId: 'try_made_up', usage: [] })]);
  } finally {
    again.close();
  }
  assert.match(find((await view(d.sb, d.sb.base)).view, 'executor', 'claude-code-login-hold')?.summary ?? '', /set in try-out try_made_up/);
});

test('(13) doctor changes nothing: with the enclosing directory missing it reads "no login yet" and leaves it missing', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [GREETING] }, {}, { wall: 'srt', choose: false });
  const enclosing = join(d.sb.base, 'vigivela-claude');
  rmSync(enclosing, { recursive: true, force: true });
  const result = await doctor(d.sb, d.sb.base, ['--json']);
  const f = find(result.json<DoctorView>(), 'executor', 'claude-code-login');
  assert.match(f?.summary ?? '', /Vigivela has no login of its own for Claude Code yet\./);
  assert.equal(existsSync(enclosing), false, 'doctor made nothing');
  const looked = await serviceRpc<LoginShowResult>(d.sb, 'login.show', {}, { token: null });
  assert.deepEqual([looked.body.ok, looked.body.present], [true, false]);
  assert.equal(existsSync(enclosing), false, 'login.show made nothing');
});
