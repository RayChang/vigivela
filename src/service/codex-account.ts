// The Codex account control operations use a separate empty wall and are
// counted by the Codex turn gate. The only enabled launcher before qualification
// is an explicit local test fixture. The native operation policy remains
// disabled until the owner accepts the remaining live qualification.
import { lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { findProgram, type Wall } from '../engine/wall.ts';
import type { Turns } from '../engine/turns.ts';
import type { ClaudeCodeHost } from '../executor/claude-code.ts';
import { CODEX_AUTH_ARGS, CODEX_LOGIN_PENDING, privateCodexAuth, codexLoginEnvironment, type CodexHome } from '../executor/codex-login.ts';
import { codexLoginBridgeRead, codexOperationPlan, findCodexProgram, type CodexLaunchPolicy, type CodexOperation } from '../executor/codex-launch.ts';
import { CODEX_MINIMUM_VERSION, codexTooOld, CodexFailure, CodexProtocol, modelList, payerOf, PASSIVE_LIMITS } from '../executor/codex-protocol.ts';
import type { CodexFacts, CodexLaunch } from '../executor/codex.ts';
import type { OfferedModel } from '../executor/looks.ts';
import { startChild, stopGroup, type StartedChild } from '../executor/process.ts';
import type { LoginShowResult } from '../core/protocol.ts';
import { SCHEMA_VERSION, type CodexLoginGrant } from '../core/contracts.ts';
import { accountFingerprint } from '../core/paths.ts';
import { isRecord } from '../executor/brief.ts';
import { endCodexControl, openCodexControls, recordCodexControl } from '../store/login-exchanges.ts';
import type { Database } from '../store/database.ts';

export async function recoverCodexControls(db: Database, now: () => string): Promise<boolean> {
  const results = await Promise.all(openCodexControls(db).map(async row => {
    if (!(await stopGroup(row.process))) return false;
    endCodexControl(db, row.controlId, now());
    return true;
  }));
  return results.every(Boolean);
}

export interface CodexAccountFixture {
  program: string;
  runtime: string;
  script: string;
}

// The fixture stays network-disabled even where the native policy names hosts.
export function fixtureCodexPolicy(fixture: CodexAccountFixture): CodexLaunchPolicy {
  return {
    kind: 'fixture',
    program: fixture.program,
    version: CODEX_MINIMUM_VERSION,
    read: [fixture.program, fixture.runtime, dirname(fixture.script)],
    release: () => {},
  };
}

// Why Codex cannot be used, or null when it can. A closed release gate is told
// before anything else; otherwise the first cause in the order a person would
// fix them, and a missing executable as the reason its preparation failed.
export function codexUnusableReason(state: {
  home: CodexHome; recovered: boolean; blocked: boolean; walled: boolean; stopping: boolean;
  closed: boolean; policy: CodexLaunchPolicy | null; unprepared: string | null;
}): string | null {
  if (state.closed) return CODEX_LOGIN_PENDING;
  if (!state.home.ok) return state.home.reason;
  if (!state.recovered || state.blocked) return 'A previous Codex control process could not be stopped.';
  if (!state.walled) return 'Codex requires the sandbox runtime wall.';
  if (state.stopping) return 'The service is stopping.';
  if (state.policy === null) return state.unprepared ?? 'The Codex executable has not been prepared yet.';
  return codexTooOld(state.policy.version);
}

interface Deps {
  home: CodexHome;
  recheck: () => CodexHome;
  policy: () => CodexLaunchPolicy | null;
  // Waits for a preparation of the executable under way, and for one of a program that was updated since the last one failed.
  prepared: () => Promise<void>;
  // Whether the release gate is closed, and why no policy is held (the preparation's reason).
  closed: () => boolean;
  unprepared: () => string | null;
  env: NodeJS.ProcessEnv;
  scratch: string;
  accountKeyPath: string;
  hidden: readonly string[];
  wall: Wall;
  turns: Turns;
  db: Database;
  recovered: boolean;
}

export class CodexAccount {
  private readonly deps: Deps;
  private readonly fingerprints = new WeakMap<ClaudeCodeHost, string>();
  private readonly homesInUse = new Map<string, Promise<void>>();
  // The account the call that holds a login now was started with.
  private readonly serving = new Map<string, ClaudeCodeHost>();
  private readonly controls = new Set<Promise<unknown>>();
  private readonly children = new Set<StartedChild>();
  private stopping = false;
  private blocked = false;
  constructor(deps: Deps) { this.deps = deps; }
  // What needs Codex waits here first: the service prepares its executable while it already works.
  prepared(): Promise<void> { return this.deps.prepared(); }
  get program(): string | null {
    const found = findCodexProgram(this.deps.env);
    return this.deps.policy()?.program ?? (found.ok ? found.program : null);
  }
  // The release gate is closed and no test fixture stands in: nothing about Codex is reported.
  get closed(): boolean { return this.deps.closed(); }
  get enabled(): boolean {
    const policy = this.deps.policy();
    return !this.stopping && !this.blocked && this.deps.recovered && policy !== null && codexTooOld(policy.version) === null && this.deps.home.ok && this.walled;
  }
  private home(): CodexHome {
    const current = this.deps.recheck();
    if (current.ok && this.deps.home.ok && current.dir === this.deps.home.dir) return current;
    return current.ok ? { ok: false, reason: 'The Codex login place changed.' } : current;
  }

  // A single managed grant must have one user at a time. Candidate homes are
  // independent, and a waiting login exchange is governed by the turn gate.
  private async acquire(dir: string): Promise<() => void> {
    const before = this.homesInUse.get(dir);
    let done!: () => void;
    const next = new Promise<void>(resolve => { done = resolve; });
    this.homesInUse.set(dir, next);
    await before;
    return () => {
      if (this.homesInUse.get(dir) === next) this.homesInUse.delete(dir);
      done();
    };
  }
  private get walled(): boolean { return this.deps.wall.containment.mode === 'srt'; }

  show(): LoginShowResult {
    const home = this.home();
    const ok = this.enabled && home.ok;
    return { schemaVersion: SCHEMA_VERSION, ok, dir: ok && home.ok ? home.dir : null,
      reason: ok ? null : codexUnusableReason({ home, recovered: this.deps.recovered, blocked: this.blocked, walled: this.walled, stopping: this.stopping, closed: this.deps.closed(), policy: this.deps.policy(), unprepared: this.deps.unprepared() }) ?? CODEX_LOGIN_PENDING,
      present: ok && home.ok && privateCodexAuth(home.dir), program: this.program, walled: this.walled };
  }

  private policy(): CodexLaunchPolicy {
    const policy = this.deps.policy();
    if (!this.enabled || !policy) throw new CodexFailure('confinement', this.show().reason ?? CODEX_LOGIN_PENDING);
    return policy;
  }

  // A person's CLI gets only the file grants and protected places that the
  // service has approved. The common policy selects the login-only hosts.
  signInGrant(approvedRead: readonly string[]): CodexLoginGrant {
    const policy = this.policy();
    return { kind: policy.kind, read: policy.read, hidden: this.deps.hidden, bridgeRead: codexLoginBridgeRead(this.deps.env.PATH, approvedRead) };
  }

  private plan(dir: string, operation: CodexOperation) {
    const policy = this.policy();
    return { ...codexOperationPlan(policy, dir, operation), version: policy.version };
  }

  // A look's account name stays inside the probe. Only the keyed digest
  // is returned to the adapter for the call's audit circumstances.
  async facts(): Promise<CodexFacts> {
    const found = await this.probe();
    return { version: found.version, fingerprint: this.fingerprints.get(found) ?? null };
  }

  // The models the account can ask for, for a second look; none where they cannot be told now.
  async models(): Promise<OfferedModel[]> {
    await this.prepared();
    const home = this.home();
    if (!this.enabled || !home.ok || !privateCodexAuth(home.dir)) return [];
    return this.deps.turns.counted('look', async () => {
      const release = await this.acquire(home.dir);
      try {
        return await this.control(home.dir, [this.program!, ...CODEX_AUTH_ARGS, 'app-server'], true, async child => {
          const protocol = new CodexProtocol(child.channel!);
          await protocol.initialize();
          const found = await modelList(protocol);
          child.channel!.closeInput();
          await child.exited;
          return found;
        });
      } catch {
        return [];
      } finally {
        release();
      }
    });
  }

  // The keyed fingerprint of the account a probe found ready (never its name), for the records of a sign-in and a sign-out.
  fingerprintOf(host: ClaudeCodeHost): string | null {
    return this.fingerprints.get(host) ?? null;
  }

  async launch(): Promise<CodexLaunch> {
    await this.prepared();
    const home = this.home();
    if (!this.enabled || !home.ok || !this.program) throw new CodexFailure('confinement', this.show().reason ?? CODEX_LOGIN_PENDING);
    const release = await this.acquire(home.dir);
    try {
      if (!privateCodexAuth(home.dir)) throw new CodexFailure('login', 'Vigivela has no usable Codex login. Run "vigivela login".');
      const account = await this.probeOnce(home.dir);
      if (account.status !== 'ready') throw new CodexFailure(account.status === 'login_required' ? 'login' : 'other', account.detail ?? 'Codex account preflight failed.');
      const plan = this.plan(home.dir, 'inference');
      this.serving.set(home.dir, account);
      return { argv: [this.program, ...CODEX_AUTH_ARGS, 'app-server'], version: plan.version, options: { ...plan.needs, environment: plan.environment }, accountFingerprint: this.fingerprints.get(account) ?? null, release: () => { this.serving.delete(home.dir); release(); } };
    } catch (error) {
      release();
      throw error;
    }
  }

  private control<T>(dir: string, argv: string[], duplex: boolean, read: (child: StartedChild) => Promise<T>): Promise<T> {
    const operation = this.runControl(dir, argv, duplex, read);
    this.controls.add(operation);
    void operation.then(() => this.controls.delete(operation), () => this.controls.delete(operation));
    return operation;
  }

  private async runControl<T>(dir: string, argv: string[], duplex: boolean, read: (child: StartedChild) => Promise<T>): Promise<T> {
    if (!this.enabled) throw new Error('Codex control is unavailable.');
    mkdirSync(this.deps.scratch, { recursive: true, mode: 0o700 });
    const empty = mkdtempSync(join(this.deps.scratch, 'codex-control-'));
    let child: StartedChild | undefined;
    let controlId: string | undefined;
    let walled: Awaited<ReturnType<Wall['wrap']>> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const plan = this.plan(dir, duplex ? 'account' : 'logout');
      walled = await this.deps.wall.wrap(argv, { root: empty, source: empty, writable: false, hidden: [] }, { ...codexLoginEnvironment(this.deps.env, dir), ...plan.environment }, plan.needs);
      if (!this.enabled) throw new Error('Codex control is unavailable.');
      child = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label, ...(duplex ? { duplex: true } : {}) }, new Date().toISOString());
      this.children.add(child);
      const record = child.record;
      controlId = recordCodexControl(this.deps.db, duplex ? 'probe' : 'logout', record);
      timer = setTimeout(() => void stopGroup(record, 0), 15_000);
      return await read(child);
    } finally {
      if (timer) clearTimeout(timer);
      if (child && !(await stopGroup(child.record, 0))) {
        this.blocked = true;
        throw new Error('The Codex control process could not be stopped.');
      }
      try {
        if (child) {
          child.release();
          this.children.delete(child);
          if (controlId) endCodexControl(this.deps.db, controlId, new Date().toISOString());
        }
      } catch (error) {
        this.blocked = true;
        throw error;
      } finally {
        walled?.release();
        rmSync(empty, { recursive: true, force: true });
      }
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await Promise.allSettled([...this.children].map(child => stopGroup(child.record, 0)));
    await Promise.allSettled([...this.controls]);
  }

  // What a person is shown of the account. A call can hold the login for minutes, and was started only once the account
  // was found ready: that is the answer then, and the look does not wait for the call to end.
  async look(): Promise<ClaudeCodeHost> {
    await this.prepared();
    for (let home = this.home(); this.enabled && home.ok && this.homesInUse.has(home.dir); home = this.home()) {
      const found = this.serving.get(home.dir);
      if (found) return found;
      await delay(100);
    }
    return this.probe();
  }

  async probe(dir?: string): Promise<ClaudeCodeHost> {
    await this.prepared();
    const base = { program: this.program, version: this.deps.policy()?.version ?? null, billingSource: null };
    const home = this.home();
    if (!this.enabled || !home.ok) return { ...base, status: 'unavailable', detail: this.show().reason };
    const stage = join(dirname(home.enclosing), basename(home.enclosing) + '-new', 'login');
    const selected = dir ?? home.dir;
    if (selected !== home.dir && selected !== stage) return { ...base, status: 'unavailable', detail: 'The Codex login place is not held by this service.' };
    return this.deps.turns.counted('look', async () => {
      const release = await this.acquire(selected);
      try { return await this.probeOnce(selected); } finally { release(); }
    });
  }

  private async probeOnce(selected: string): Promise<ClaudeCodeHost> {
    const base = { program: this.program, version: this.deps.policy()?.version ?? null, billingSource: null };
    if (!privateCodexAuth(selected)) return { ...base, status: 'login_required', detail: 'Vigivela has no usable Codex login.' };
    try {
      const observation = await this.control(selected, [this.program!, ...CODEX_AUTH_ARGS, 'app-server'], true, async child => {
        const protocol = new CodexProtocol(child.channel!);
        await protocol.initialize();
        const account = await protocol.request('account/read', { refreshToken: false });
        const found = payerOf(account);
        const name = isRecord(account.account) ? account.account.email : null;
        const fingerprint = typeof name === 'string' && name !== '' ? accountFingerprint(name, this.deps.accountKeyPath) : null;
        const limits = await protocol.request('account/rateLimits/read', PASSIVE_LIMITS);
        const snapshot = isRecord(limits.rateLimitsByLimitId) && isRecord(limits.rateLimitsByLimitId.codex) ? limits.rateLimitsByLimitId.codex : limits.rateLimits;
        if (!isRecord(snapshot) || 'subscription:' + snapshot.planType !== found ||
            snapshot.spendControlReached !== false || !isRecord(snapshot.credits) ||
            snapshot.credits.hasCredits !== false || snapshot.credits.unlimited !== false ||
            typeof limits.ordinaryUsageAllowed !== 'boolean') throw new Error('Uncorroborated included subscription metadata.');
        child.channel!.closeInput();
        if ((await child.exited).code !== 0 || !privateCodexAuth(selected)) throw new Error('Incomplete check.');
        await protocol.finish();
        return { payer: found, fingerprint };
      });
      const host: ClaudeCodeHost = { ...base, status: 'ready', billingSource: observation.payer, detail: null };
      if (observation.fingerprint !== null) this.fingerprints.set(host, observation.fingerprint);
      return host;
    } catch (error) {
      return { ...base, status: error instanceof CodexFailure && error.reason === 'login' ? 'login_required' : 'unavailable', detail: 'Codex could not confirm its managed subscription login.' };
    }
  }

  async signOut(program: string, dir: string): Promise<boolean> {
    await this.prepared();
    const home = this.home();
    if (!this.enabled || !home.ok || dir !== home.dir || program !== this.program) return false;
    const release = await this.acquire(dir);
    try {
      if (!privateCodexAuth(dir)) return false;
      return await this.control(dir, [program, ...CODEX_AUTH_ARGS, 'logout'], false, async child => {
        if ((await child.exited).code !== 0) return false;
        try { lstatSync(join(dir, 'auth.json')); return false; }
        catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
      });
    } catch { return false; } finally { release(); }
  }
}
