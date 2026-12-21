// Operator-only, account-only native qualification. No action is performed
// without an explicit operation. This harness never starts a thread or turn,
// redeems credits, changes a production login, or reads credential contents.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { CODEX_AUTH_ARGS, checkCodexHome, codexLoginEnvironment, privateCodexAuth } from '../../src/executor/codex-login.ts';
import { CODEX_VERSION, CodexProtocol, PASSIVE_LIMITS, passingLimit, payerOf } from '../../src/executor/codex-protocol.ts';
import { RENEWAL_CLOSE_SERVICES } from '../../src/executor/claude-code.ts';
import { startChild, stopGroup, type StartedChild } from '../../src/executor/process.ts';
import { detectWall, findProgram, type WalledCommand } from '../../src/engine/wall.ts';
import { isRecord } from '../../src/executor/brief.ts';
import { bridgePrefix } from '../../test/helpers/wall.ts';

const USAGE = 'Usage: bun run tasks/2026-12-21-codex-executor/account-qualification.ts prepare | login <qualification-login> | account <qualification-login>';
const [operation, named] = process.argv.slice(2);
const ownerHome = homedir();
const ownerEnv = { ...process.env };
const privateParent = join(ownerHome, '.local', 'state');
const prefix = 'vigivela-codex-qualification-';

function prepare(): void {
  mkdirSync(privateParent, { recursive: true, mode: 0o700 });
  const enclosing = realpathSync(mkdtempSync(join(privateParent, prefix)));
  const dir = join(enclosing, 'login');
  mkdirSync(dir, { mode: 0o700 });
  chmodSync(enclosing, 0o700);
  console.log(dir);
}

interface FileFacts {
  size: number;
  mtime: number;
  mode: number;
  ino: number;
}
function facts(dir: string): FileFacts | null {
  try {
    const stat = lstatSync(join(dir, 'auth.json'));
    return { size: stat.size, mtime: stat.mtimeMs, mode: stat.mode & 0o777, ino: stat.ino };
  } catch { return null; }
}

async function qualify(kind: 'login' | 'account', login: string): Promise<void> {
  if (!isAbsolute(login) || basename(login) !== 'login' || !basename(dirname(login)).startsWith(prefix) ||
      realpathSync(dirname(dirname(login))) !== realpathSync(privateParent)) {
    throw new Error('Use a private qualification login created by prepare.');
  }
  const root = realpathSync(mkdtempSync('/tmp/vgv-account-'));
  const empty = join(root, 'empty');
  const home = join(root, 'home');
  mkdirSync(empty, { mode: 0o700 });
  mkdirSync(home, { mode: 0o700 });
  let wall: Awaited<ReturnType<typeof detectWall>> | null = null;
  let wrapped: WalledCommand | null = null;
  let child: StartedChild | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interrupt = (): void => { if (child) void stopGroup(child.record, 0); };
  process.on('SIGINT', interrupt);
  try {
    const ownerCodex = ownerEnv.CODEX_HOME || join(ownerHome, '.codex');
    const owned = checkCodexHome({ ...ownerEnv, VIGIVELA_CODEX_LOGIN_DIR: login },
      { stateDir: join(root, 'state'), runtimeDir: join(root, 'run') },
      [join(ownerHome, '.claude')]);
    if (!owned.ok) throw new Error(owned.reason);
    const dir = owned.dir;
    if (kind === 'login' && existsSync(join(dir, 'auth.json'))) throw new Error('This is a first-login trial; prepare a fresh qualification home.');
    if (kind === 'account' && !privateCodexAuth(dir)) throw new Error('The qualification login has no valid private file grant.');
    const priorOwner = facts(ownerCodex);
    const before = facts(dir);
    const program = findProgram('codex', ownerEnv.PATH);
    if (!program) throw new Error('Codex is not on PATH.');
    const binary = realpathSync(program);
    const env = codexLoginEnvironment({ ...ownerEnv, HOME: home, TMPDIR: root }, dir);
    const version = spawnSync(binary, ['--version'], { cwd: empty, env, encoding: 'utf8', timeout: 5000 });
    if (version.status !== 0 || version.stdout.trim() !== 'codex-cli ' + CODEX_VERSION) throw new Error('The native binary does not have the pinned version.');
    process.env.HOME = home;
    wall = await detectWall({
      mode: 'srt', read: bridgePrefix(ownerEnv.PATH).join(':'),
      hidden: [dir, ownerCodex, join(ownerHome, '.claude')], path: ownerEnv.PATH,
      helperDir: join(root, 'wall'), log: message => console.log(message.replaceAll(root, '<scratch>')),
    });
    if (wall.containment.mode !== 'srt') throw new Error('The sandbox runtime is unavailable.');
    // Initial source-derived allowlist. No wildcard, other origin, API-key
    // endpoint or inference request is authorized by an account trial.
    const hosts = kind === 'login' ? ['auth.openai.com'] : ['auth.openai.com', 'chatgpt.com'];
    const argv = [binary, ...CODEX_AUTH_ARGS, ...(kind === 'login' ? ['login', '--device-auth'] : ['app-server'])];
    wrapped = await wall.wrap(argv, { root: empty, source: empty, writable: false }, env, {
      hosts, read: [binary, dir], write: [dir], inherit: ['CODEX_HOME'],
      closeServices: RENEWAL_CLOSE_SERVICES, refuseKeychainWrites: true,
    });
    child = startChild(wrapped.argv, { cwd: wrapped.cwd, env: wrapped.env,
      ...(kind === 'login' ? { onOutput: (chunk: Buffer) => { process.stdout.write(chunk); } } : { duplex: true }),
    }, new Date().toISOString());
    timer = setTimeout(interrupt, kind === 'login' ? 900_000 : 30_000);
    if (kind === 'login') {
      const exit = await child.exited;
      if (exit.code !== 0 || !privateCodexAuth(dir)) throw new Error('The native login did not produce a private file grant.');
      console.log(JSON.stringify({ login: 'file-grant-present', ownerMetadataUnchanged: JSON.stringify(priorOwner) === JSON.stringify(facts(ownerCodex)) }));
    } else {
      const protocol = new CodexProtocol(child.channel!);
      await protocol.initialize();
      const payer = payerOf(await protocol.request('account/read', { refreshToken: false }));
      const reply = await protocol.request('account/rateLimits/read', PASSIVE_LIMITS);
      const snapshot = isRecord(reply.rateLimitsByLimitId) && isRecord(reply.rateLimitsByLimitId.codex) ? reply.rateLimitsByLimitId.codex : reply.rateLimits;
      if (!isRecord(snapshot) || 'subscription:' + snapshot.planType !== payer) throw new Error('The account and quota snapshot did not agree.');
      child.channel!.closeInput();
      if ((await child.exited).code !== 0) throw new Error('The account-only process did not end successfully.');
      await protocol.finish();
      const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
      const boolean = (value: unknown) => typeof value === 'boolean' ? value : null;
      const window = (value: unknown) => isRecord(value) ? { usedPercent: finite(value.usedPercent), resetsAt: finite(value.resetsAt), windowDurationMins: finite(value.windowDurationMins) } : null;
      const credits = isRecord(snapshot.credits) ? { hasCredits: boolean(snapshot.credits.hasCredits), unlimited: boolean(snapshot.credits.unlimited) } : null;
      const category = ['rate_limit_reached', 'workspace_owner_credits_depleted', 'workspace_member_credits_depleted', 'workspace_owner_usage_limit_reached', 'workspace_member_usage_limit_reached'].find(value => value === snapshot.rateLimitReachedType) ?? null;
      console.log(JSON.stringify({
        payer, ordinaryUsageAllowed: boolean(reply.ordinaryUsageAllowed), limitCategory: category,
        spendControlReached: boolean(snapshot.spendControlReached), primary: window(snapshot.primary), secondary: window(snapshot.secondary),
        credits, passing: passingLimit(reply, payer, Date.now()), grantMetadataChanged: JSON.stringify(before) !== JSON.stringify(facts(dir)),
        ownerMetadataUnchanged: JSON.stringify(priorOwner) === JSON.stringify(facts(ownerCodex)),
      }, null, 2));
    }
  } finally {
    if (timer) clearTimeout(timer);
    process.off('SIGINT', interrupt);
    if (child) { await stopGroup(child.record, 0); child.release(); }
    wrapped?.release();
    await wall?.close();
    if (ownerEnv.HOME === undefined) delete process.env.HOME;
    else process.env.HOME = ownerEnv.HOME;
    rmSync(root, { recursive: true, force: true });
  }
}

if (operation === 'prepare' && named === undefined) prepare();
else if ((operation === 'login' || operation === 'account') && named && process.argv.length === 4) {
  try { await qualify(operation, named); }
  catch { console.error('Account qualification did not complete. No raw provider response has been retained.'); process.exitCode = 1; }
} else {
  console.log(USAGE);
  if (operation !== undefined && operation !== '--help') process.exitCode = 1;
}
