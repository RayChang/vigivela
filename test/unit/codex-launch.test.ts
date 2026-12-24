import { spawnSync } from 'node:child_process';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CODEX_NOT_ON_PATH, CodexPolicyHolder, codexOperationPlan, codexOwnerPaths, codexProgramMark, findCodexProgram, loginBridgeRead, stageNativeCodexPolicy, trustedSystemCa, type CodexLaunchPolicy, type CodexOperation } from '../../src/executor/codex-launch.ts';
import { CODEX_MINIMUM_VERSION } from '../../src/executor/codex-protocol.ts';
import { CODEX_LOGIN_PENDING, codexLoginEnvironment } from '../../src/executor/codex-login.ts';
import { detectWall, walledEnvironment, type Wall, type WallNeeds } from '../../src/engine/wall.ts';
import { bridgePrefix } from '../helpers/wall.ts';
import { Turns } from '../../src/engine/turns.ts';
import { openDatabase } from '../../src/store/database.ts';
import { CodexAccount } from '../../src/service/codex-account.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

afterEach(cleanup);

// Whether a process with this command line runs anywhere on the machine.
const sleeping = (line: string): boolean => spawnSync('pgrep', ['-f', `^${line}$`]).status === 0;

function versionWall(calls: { argv: readonly string[]; needs: WallNeeds | undefined; env: NodeJS.ProcessEnv }[]): Wall {
  return {
    containment: { mode: 'srt', detail: null },
    async wrap(argv, view, env, needs) {
      calls.push({ argv, needs, env });
      return { argv: [...argv], cwd: view.source, label: argv[0]!, env, release() {} };
    },
    refuses: () => null,
    environment: env => env,
    async close() {},
  };
}

async function executable(version: string): Promise<{ source: string; owner: string }> {
  const owner = join(realpathSync(await makeTempDir('vgv-codex-owner-')), '.codex');
  const source = join(owner, 'packages', 'codex');
  mkdirSync(dirname(source), { recursive: true, mode: 0o700 });
  writeFileSync(source, `#!/bin/sh\n[ "$1" = --version ] || exit 99\nprintf '%s\\n' '${version}'\n`, { mode: 0o700 });
  return { source, owner };
}

test('the Codex fixture is offline: none of its operations reaches a host', async () => {
  const fixture: CodexLaunchPolicy = { kind: 'fixture', program: '/fixture/codex', version: CODEX_MINIMUM_VERSION, read: ['/fixture/codex'], release() {} };
  for (const operation of ['login', 'account', 'inference', 'logout'] as const) {
    assert.deepEqual(codexOperationPlan(fixture, '/fixture/login', operation).needs.hosts, []);
  }
});

test('the native executable is staged apart from the private home and version-checked with an offline wall', async () => {
  const { source, owner } = await executable(`codex-cli ${CODEX_MINIMUM_VERSION}`);
  const calls: Parameters<typeof versionWall>[0] = [];
  const before = readFileSync(source);
  const alias = join(dirname(owner), 'codex-on-path');
  symlinkSync(source, alias);
  const policy = await stageNativeCodexPolicy(alias, [owner], versionWall(calls));
  try {
    assert.equal(policy.kind, 'native');
    assert.equal(policy.version, CODEX_MINIMUM_VERSION);
    assert.notEqual(policy.program, source);
    assert.equal(policy.program.startsWith(owner + '/'), false);
    assert.deepEqual(readFileSync(policy.program), before);
    assert.deepEqual(readFileSync(source), before);
    assert.equal(lstatSync(source).mode & 0o777, 0o700);
    assert.equal(lstatSync(policy.program).mode & 0o777, 0o500);
    assert.deepEqual(policy.read, [policy.program]);
    assert.deepEqual(calls.map(c => c.argv), [[policy.program, '--version']]);
    assert.deepEqual(calls[0]!.needs?.hosts, []);
    assert.equal(calls[0]!.env.CODEX_HOME?.startsWith(owner + '/'), false);
  } finally { policy.release(); }
  assert.equal(existsSync(policy.program), false);
  assert.equal(existsSync(source), true);
});

test('the staged executable can be verified by the actual offline wall while its source home stays hidden', async () => {
  const { source, owner } = await executable(`codex-cli ${CODEX_MINIMUM_VERSION}`);
  const helpers = await makeTempDir('vgv-codex-program-wall-');
  const wall = await detectWall({ mode: 'srt', read: bridgePrefix().join(':'), hidden: [owner], path: process.env.PATH, helperDir: helpers, log: () => {} });
  try {
    const policy = await stageNativeCodexPolicy(source, [owner], wall);
    try { assert.equal(policy.version, CODEX_MINIMUM_VERSION); }
    finally { policy.release(); }
  } finally { await wall.close(); }
});

test('a version below the lowest one or an unavailable wall never yields a native launch policy, and any version from it on does', async () => {
  const calls: Parameters<typeof versionWall>[0] = [];
  const lowest = CODEX_MINIMUM_VERSION.replaceAll('.', '\\.');
  for (const [said, told] of [['codex-cli 0.172.0', `Codex CLI 0\\.172\\.0 is too old: Vigivela needs ${lowest} or later`], ['codex-cli 0.179.0-alpha.9', 'too old'], ['codex-cli of today', 'did not say its version'], [`codex-cli ${'9'.repeat(20)}.0.0`, 'did not say its version']] as const) {
    const { source, owner } = await executable(said);
    await assert.rejects(stageNativeCodexPolicy(source, [owner], versionWall(calls)), new RegExp(told));
    assert.equal(existsSync(calls.at(-1)!.argv[0]!), false);
  }
  for (const version of ['0.180.0', '0.181.0-alpha.13', '1.0.0']) {
    const { source, owner } = await executable(`codex-cli ${version}`);
    const policy = await stageNativeCodexPolicy(source, [owner], versionWall(calls));
    assert.equal(policy.version, version, 'the version in use is the one the program says');
    policy.release();
  }
  const made = calls.length;
  const { source, owner } = await executable(`codex-cli ${CODEX_MINIMUM_VERSION}`);
  await assert.rejects(stageNativeCodexPolicy(source, [owner], { ...versionWall(calls), containment: { mode: 'off', detail: null } }), /sandbox runtime/);
  assert.equal(calls.length, made);
});

test('each native operation has only its own hosts, private grant, and explicit platform trust environment', () => {
  const policy = { kind: 'native' as const, read: ['/managed/codex'] };
  const dir = '/managed/login';
  const expected: Record<CodexOperation, string[]> = {
    login: ['auth.openai.com'], account: ['auth.openai.com', 'chatgpt.com'],
    inference: ['auth.openai.com', 'chatgpt.com'], logout: ['auth.openai.com'],
  };
  for (const operation of Object.keys(expected) as CodexOperation[]) {
    const { needs, environment } = codexOperationPlan(policy, dir, operation);
    assert.deepEqual(needs.hosts, expected[operation]);
    assert.deepEqual(needs.write, [dir]);
    assert.ok(needs.read?.includes('/managed/codex'));
    assert.ok(needs.read?.includes(dir));
    assert.equal(needs.refuseKeychainWrites, true);
    assert.ok(needs.closeServices?.includes('com.apple.securityd.*'));
    assert.equal(environment.CODEX_HOME, dir);
    const ambient = { OPENAI_API_KEY: 'synthetic', CODEX_CA_CERTIFICATE: '/ambient/ca', SSL_CERT_FILE: '/ambient/ca' };
    const sanitized = walledEnvironment({ ...ambient, ...environment }, needs);
    assert.equal(codexLoginEnvironment(ambient, dir).SSL_CERT_FILE, undefined);
    assert.equal(sanitized.OPENAI_API_KEY, undefined);
    assert.equal(sanitized.CODEX_CA_CERTIFICATE, undefined);
    if (process.platform === 'darwin') {
      assert.equal(sanitized.SSL_CERT_FILE, '/private/etc/ssl/cert.pem');
      assert.ok(needs.inherit?.includes('SSL_CERT_FILE'));
      assert.ok(needs.read?.includes('/private/etc/ssl/cert.pem'));
    } else {
      assert.equal(sanitized.SSL_CERT_FILE, undefined);
      assert.equal(needs.inherit?.includes('SSL_CERT_FILE'), false);
    }
  }
});

test('the Mac PEM bundle must be root-owned, regular and free of group or world write access', () => {
  const stat = { uid: 0, mode: 0o100644, isFile: () => true };
  assert.equal(trustedSystemCa(stat), true);
  assert.equal(trustedSystemCa({ ...stat, uid: 501 }), false);
  assert.equal(trustedSystemCa({ ...stat, mode: 0o100664 }), false);
  assert.equal(trustedSystemCa({ ...stat, mode: 0o100646 }), false);
  assert.equal(trustedSystemCa({ ...stat, isFile: () => false }), false);
  if (process.platform === 'darwin') assert.equal(trustedSystemCa(lstatSync('/private/etc/ssl/cert.pem')), true);
});

test('the owner default and explicit Codex homes are separately excluded', () => {
  assert.deepEqual(codexOwnerPaths({ HOME: '/owner', CODEX_HOME: '/alternate' }), ['/owner/.codex', '/alternate']);
  assert.deepEqual(codexOwnerPaths({ HOME: '/owner' }), ['/owner/.codex']);
});


test('an external bridge receives only its installation directory already approved for the wall', () => {
  const bridge = '/package-manager/Cellar/socat/1/bin/socat';
  assert.deepEqual(loginBridgeRead(bridge, ['/package-manager']), ['/package-manager']);
  assert.deepEqual(loginBridgeRead(bridge, ['/']), ['/package-manager']);
  assert.deepEqual(loginBridgeRead(bridge, ['/package-manager/Cellar/socat/1']), ['/package-manager/Cellar/socat/1']);
  assert.throws(() => loginBridgeRead(bridge, ['/unrelated']), /approved wall directories/);
  assert.deepEqual(loginBridgeRead('/usr/bin/socat', []), []);
});

function policyOf(released: { count: number }): CodexLaunchPolicy {
  return { kind: 'native', program: '/staged/codex', version: CODEX_MINIMUM_VERSION, read: ['/staged/codex'], release() { released.count += 1; } };
}

test('a Codex executable that could not be prepared is prepared again on request, kept once held, and freed once', async () => {
  const freed = { count: 0 };
  let calls = 0;
  const holder = new CodexPolicyHolder(null, async () => {
    calls += 1;
    if (calls === 1) throw new Error('no wall yet');
    return policyOf(freed);
  }, true);
  assert.equal(holder.closed, false);
  assert.match(holder.problem ?? '', /not been prepared yet/);
  await assert.rejects(holder.prepare(), /no wall yet/);
  assert.equal(holder.current, null);
  assert.equal(holder.problem, 'no wall yet', 'the reason of the failed preparation is kept');
  const held = await holder.prepare();
  assert.equal(holder.current, held);
  assert.equal(holder.problem, null);
  assert.equal(calls, 2);
  assert.equal(await holder.prepare(), held);
  assert.equal(calls, 2, 'a held policy is never staged twice');
  holder.release();
  holder.release();
  assert.equal(freed.count, 1);
  assert.equal(holder.current, null);
});

test('a Codex that could not be prepared is tried again once its program is another one, and not before', async () => {
  const { source } = await executable('codex-cli 0.172.0');
  const link = join(dirname(dirname(source)), 'codex-on-path');
  symlinkSync(source, link);
  let calls = 0;
  const holder = new CodexPolicyHolder(null, async () => {
    calls += 1;
    if (calls === 1) throw new Error('too old');
    return policyOf({ count: 0 });
  }, true, () => codexProgramMark({ VIGIVELA_CODEX: link }));
  await holder.refreshed();
  assert.equal(calls, 0, 'the first preparation is the service\'s own');
  await assert.rejects(holder.prepare(), /too old/);
  await holder.refreshed();
  assert.equal(calls, 1);
  assert.equal(holder.problem, 'too old');
  // The owner updates Codex: the name on the PATH leads to another program now.
  const newer = await executable('codex-cli 0.180.0');
  unlinkSync(link);
  symlinkSync(newer.source, link);
  await Promise.all([holder.refreshed(), holder.refreshed()]);
  assert.equal(calls, 2, 'two that ask at once share one preparation');
  assert.equal(holder.problem, null);
  assert.ok(holder.current);
  // Written over in place counts as another one too, and a program that is gone is told apart from one that is there.
  const before = codexProgramMark({ VIGIVELA_CODEX: link });
  writeFileSync(newer.source, '#!/bin/sh\necho codex-cli 0.181.0\n');
  const after = codexProgramMark({ VIGIVELA_CODEX: link });
  assert.notEqual(after, before);
  unlinkSync(newer.source);
  assert.notEqual(codexProgramMark({ VIGIVELA_CODEX: link }), after);
});

test('whoever needs Codex can wait for a preparation under way, whether it succeeds or fails; a stop breaks it off and starts none again', async () => {
  const freed = { count: 0 };
  let finish!: (policy: CodexLaunchPolicy) => void;
  const holder = new CodexPolicyHolder(null, () => new Promise(resolve => { finish = resolve; }), true);
  await holder.settled();
  const preparing = holder.prepare();
  let settled = false;
  const waiting = holder.settled().then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  finish(policyOf(freed));
  await waiting;
  assert.equal(holder.current, await preparing);
  // A stop leaves a held policy to its release: calls may still run on it.
  await holder.stop();
  assert.ok(holder.current);

  const failing = new CodexPolicyHolder(null, async () => { throw new Error('no wall yet'); }, true);
  failing.prepare().catch(() => {});
  await failing.settled();
  assert.equal(failing.problem, 'no wall yet');

  let calls = 0;
  const stopped = new CodexPolicyHolder(null, signal => new Promise((_, reject) => { calls += 1; signal.addEventListener('abort', () => reject(new Error('broken off'))); }), true);
  const broken = stopped.prepare();
  const refused = assert.rejects(broken, /broken off/);
  await stopped.stop();
  await refused;
  await assert.rejects(stopped.prepare(), /stopping/);
  assert.equal(calls, 1);
});

test('the version check leaves the service free to work, and is broken off at once with its process and its copy', async () => {
  const dir = realpathSync(await makeTempDir('vgv-codex-slow-'));
  const source = join(dir, 'codex');
  writeFileSync(source, '#!/bin/sh\nsleep 286\n', { mode: 0o700 });
  const calls: Parameters<typeof versionWall>[0] = [];
  const controller = new AbortController();
  const wall = versionWall(calls);
  let released = 0;
  const staging = stageNativeCodexPolicy(source, [], { ...wall, wrap: async (...args) => ({ ...await wall.wrap(...args), release() { released += 1; } }) }, controller.signal);
  const refused = assert.rejects(staging, /stopping/);
  // The check runs for 286 s: this goes on only because it does not hold the thread.
  await waitFor('the version check to start', async () => (calls.length > 0 && sleeping('sleep 286') ? true : undefined));
  const began = Date.now();
  controller.abort();
  await refused;
  assert.ok(Date.now() - began < 5_000);
  assert.equal(sleeping('sleep 286'), false);
  assert.equal(existsSync(dirname(calls[0]!.argv[0]!)), false);
  assert.equal(released, 1);
});

test('a look at the Codex account waits for the preparation under way', async () => {
  let policy: CodexLaunchPolicy | null = null;
  let ready!: () => void;
  const prepared = new Promise<void>(resolve => { ready = resolve; });
  const home = { ok: true as const, dir: '/nowhere/login', enclosing: '/nowhere', present: true };
  const account = new CodexAccount({
    home, recheck: () => home, policy: () => policy, prepared: () => prepared, closed: () => false, unprepared: () => (policy ? null : 'not prepared'),
    env: { VIGIVELA_CODEX: '/nonexistent/codex' }, scratch: '/nowhere', accountKeyPath: '/nowhere', hidden: [], wall: versionWall([]), turns: new Turns(), db: null as never, recovered: true,
  });
  const looks = Promise.all([account.probe(), account.launch().then(() => 'launched', (error: Error) => error.message)]);
  await Promise.resolve();
  policy = policyOf({ count: 0 });
  ready();
  const [found, launch] = await looks;
  assert.equal(found.version, CODEX_MINIMUM_VERSION);
  assert.equal(found.status, 'login_required');
  assert.match(launch, /no usable Codex login/);
});

test('a look at the Codex account does not wait for the call that holds the login', async () => {
  const dir = realpathSync(await makeTempDir('vgv-codex-busy-'));
  const login = join(dir, 'state', 'login');
  mkdirSync(login, { recursive: true, mode: 0o700 });
  writeFileSync(join(login, 'auth.json'), 'synthetic fixture grant', { mode: 0o600 });
  const program = join(dir, 'codex');
  writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, '../helpers/fake-codex.ts')}' --fixture-home '${login}' "$@"\n`, { mode: 0o700 });
  const db = openDatabase(join(dir, 'vigivela.db'));
  try {
    const home = { ok: true as const, dir: login, enclosing: join(dir, 'state'), present: true };
    const account = new CodexAccount({
      home, recheck: () => home, policy: () => ({ kind: 'fixture', program, version: CODEX_MINIMUM_VERSION, read: [], release() {} }), prepared: async () => {}, closed: () => false, unprepared: () => null,
      env: process.env, scratch: join(dir, 'work'), accountKeyPath: join(dir, 'key'), hidden: [], wall: versionWall([]), turns: new Turns(), db, recovered: true,
    });
    const call = await account.launch();
    const second = account.launch();
    // The login is held, and another call waits for it: this would wait for both.
    assert.deepEqual([(await account.look()).status, (await account.look()).billingSource], ['ready', 'subscription:plus']);
    call.release!();
    (await second).release!();
    assert.equal((await account.look()).status, 'ready');
  } finally {
    db.close();
  }
});

test('with native Codex not released, preparing again never stages anything, and the fixture is held', async () => {
  const never = async (): Promise<CodexLaunchPolicy> => { throw new Error('Native discovery must not run.'); };
  const holder = new CodexPolicyHolder(null, never, false);
  assert.equal(await holder.prepare(), null);
  assert.equal(await holder.prepare(), null);
  assert.equal(holder.current, null);
  assert.equal(holder.closed, true);
  assert.equal(holder.problem, CODEX_LOGIN_PENDING);
  const fixture: CodexLaunchPolicy = { kind: 'fixture', program: '/fixture/codex', version: CODEX_MINIMUM_VERSION, read: [], release() {} };
  const withFixture = new CodexPolicyHolder(fixture, never, false);
  assert.equal(await withFixture.prepare(), fixture);
  assert.equal(withFixture.current, fixture);
  assert.equal(withFixture.closed, false);
  assert.equal(withFixture.problem, null);
});

test('a failed preparation keeps a short reason, a system error only its code, and a throw that is not an error a sentence of its own', async () => {
  const long = new CodexPolicyHolder(null, async () => { throw new Error(`x${'y'.repeat(2000)}`); }, true);
  await assert.rejects(long.prepare());
  assert.ok((long.problem ?? '').length <= 400);
  assert.ok((long.problem ?? '').startsWith('xyyy'));
  const odd = new CodexPolicyHolder(null, async () => { throw 42; }, true);
  await assert.rejects(odd.prepare());
  assert.equal(odd.problem, 'The Codex executable could not be prepared.');
  const system = new CodexPolicyHolder(null, async () => {
    throw Object.assign(new Error("EACCES: permission denied, copyfile '/home/someone/.local/bin/codex' -> '/state/codex-x/codex'"), { code: 'EACCES' });
  }, true);
  await assert.rejects(system.prepare(), /EACCES/);
  assert.equal(system.problem, 'The Codex executable could not be staged (EACCES).', 'a system error is told by its code, never its paths');
});

test('VIGIVELA_CODEX names the Codex program, else the service looks on its PATH, and each miss says what to do', async () => {
  const { source } = await executable(`codex-cli ${CODEX_MINIMUM_VERSION}`);
  const dir = dirname(source);
  assert.deepEqual(findCodexProgram({ VIGIVELA_CODEX: source, PATH: '/nowhere' }), { ok: true, program: source });
  for (const named of [join(dir, 'missing'), 'codex', dir]) {
    const found = findCodexProgram({ VIGIVELA_CODEX: named, PATH: dir });
    assert.equal(found.ok, false, `${named} is not taken`);
    assert.match(found.ok ? '' : found.reason, /VIGIVELA_CODEX names a path that is not a program the service can start/);
  }
  const onPath = findCodexProgram({ PATH: dir });
  assert.equal(onPath.ok, true);
  assert.equal(onPath.ok ? onPath.program.endsWith('/codex') : false, true);
  assert.deepEqual(findCodexProgram({ PATH: '/nowhere', VIGIVELA_CODEX: '' }), { ok: false, reason: CODEX_NOT_ON_PATH });
  assert.match(CODEX_NOT_ON_PATH, /not on the PATH of the service/);
  assert.match(CODEX_NOT_ON_PATH, /VIGIVELA_CODEX/);
});
