// A change of Vigivela's own login of Claude Code, made by the service (spec section 5, slice 4a).
//
// The owner's command signs in with the program's own sign-in into a new place, and the service checks that login and who
// pays, then puts it in the place of the former one with two renames, recorded beforehand. The new place is a directory
// beside the one around the login, named after it with `-new`; in it `login` is the new login and `former` the one that was
// moved aside. Nothing of a login is read, printed, logged or recorded here: the files are moved, and only their existence
// and their kind are looked at. The program is asked (with the new place named) whether it is signed in and who pays.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  SCHEMA_VERSION,
  type LoginCancelResult,
  type LoginCheckResult,
  type LoginExchangeState,
  type LoginRetried,
  type LoginRetryFailed,
  type LoginPayerDifference,
  type LoginPrepareResult,
  type LoginReplaceResult,
  type LogoutCancelResult,
  type LogoutPrepareResult,
  type LogoutRunResult,
  type LogoutState,
} from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import { retryBySignIn, type SignInRetries } from '../engine/login-retries.ts';
import type { Turns } from '../engine/turns.ts';
import { privateCodexAuth } from '../executor/codex-login.ts';
import type { ClaudeCodeHost } from '../executor/claude-code.ts';
import { transaction, type Database } from '../store/database.ts';
import { getOrderById, listOpenOrderIds } from '../store/orders.ts';
import { insertWanted, markDone, markFailed, markRenamed, openExchange, type LoginAgent } from '../store/login-exchanges.ts';
import { latestChoicesOfProjects } from '../store/executors.ts';
import { latestMachineSettings } from '../store/machine.ts';
import { DEFAULT_CALL_TIMEOUT_SECONDS } from './executors.ts';

const CLAUDE_CODE = 'claude-code';

// The reservation lapses after this long without a question (settable: VIGIVELA_LOGIN_RESERVATION_SECONDS).
export const LOGIN_RESERVATION_SECONDS = 60;

// The points between two steps of the exchange, where a test may end the service.
export const EXCHANGE_POINTS = ['after_record', 'after_first_rename', 'after_second_rename', 'after_delete'] as const;
export type ExchangePoint = (typeof EXCHANGE_POINTS)[number];

// --- The new place -------------------------------------------------------------------------------------

// Beside the directory around the login, named after it with `-new`.
export function newPlaceOf(loginDir: string): string {
  const enclosing = dirname(loginDir);
  return join(dirname(enclosing), `${basename(enclosing)}-new`);
}

const kindOf = (path: string): 'none' | 'directory' | 'other' => {
  try {
    return lstatSync(path).isDirectory() ? 'directory' : 'other';
  } catch {
    return 'none';
  }
};

// Remove the new place and all that is in it. A link or a file in its name is removed as itself.
export function clearNewPlace(newPlace: string): void {
  const kind = kindOf(newPlace);
  if (kind === 'none') return;
  if (kind === 'other') unlinkSync(newPlace);
  else rmSync(newPlace, { recursive: true, force: true });
}

export type NewPlace = { ok: true; place: string; dir: string } | { ok: false; reason: string };

const deviceOfPath = (path: string): number => statSync(path).dev;

// Make the new place anew, private to its owner, and say where the program's sign-in keeps its login in it. The place must
// lie on the same file system as the directory that holds the login's place: the exchange is two renames. A reason names no
// directory.
export function makeNewPlace(loginDir: string, options: { deviceOf?: (path: string) => number } = {}): NewPlace {
  const deviceOf = options.deviceOf ?? deviceOfPath;
  const place = newPlaceOf(loginDir);
  const enclosing = dirname(loginDir);
  try {
    clearNewPlace(place);
    mkdirSync(place, { recursive: true, mode: 0o700 });
    chmodSync(place, 0o700);
    // The login's place may not be made yet (nothing was signed in): then the directory around it is the nearest that is.
    let holder = enclosing;
    while (kindOf(holder) === 'none' && dirname(holder) !== holder) holder = dirname(holder);
    if (deviceOf(place) !== deviceOf(holder)) {
      clearNewPlace(place);
      return { ok: false, reason: "The new place for the sign-in is not on the same file system as the login's place, so the exchange could not be made with two renames." };
    }
    return { ok: true, place, dir: join(place, 'login') };
  } catch {
    return { ok: false, reason: 'The new place for the sign-in could not be made.' };
  }
}

export type NewLoginCheck = { ok: true } | { ok: false; reason: string };

// The new place holds the login and the program's lock beside it, and nothing else; the login is a real directory and its
// `.credentials.json` a real file (on a Mac that file is what shows that the sign-in stayed out of the keychain). Nothing
// is opened. A reason names no directory.
export function checkNewLogin(place: string, agent: LoginAgent = CLAUDE_CODE): NewLoginCheck {
  try {
    const stat = lstatSync(place);
    if (!stat.isDirectory()) return { ok: false, reason: 'The new place is not a directory.' };
    if (stat.uid !== (process.getuid?.() ?? stat.uid)) return { ok: false, reason: 'The new place is owned by another user.' };
    if ((stat.mode & 0o777) !== 0o700) return { ok: false, reason: 'The new place is not private to its owner (mode 0700).' };
    if (readdirSync(place).some((entry) => entry !== 'login' && entry !== 'login.lock')) return { ok: false, reason: 'The new place holds something other than the login and its lock.' };
    if (!lstatSync(join(place, 'login')).isDirectory()) return { ok: false, reason: 'The new login is not a directory.' };
    const auth = lstatSync(join(place, 'login', agent === CLAUDE_CODE ? '.credentials.json' : 'auth.json'));
    if (agent === 'codex-cli' && !privateCodexAuth(join(place, 'login'))) return { ok: false, reason: 'The Codex login file is not a private, unlinked file.' };
    if (!auth.isFile()) return { ok: false, reason: 'The sign-in left no login file.' };
  } catch {
    return { ok: false, reason: 'The sign-in left no login in the new place.' };
  }
  return { ok: true };
}

// --- Who pays ------------------------------------------------------------------------------------------

// The projects whose agreed payer is not `payer`, and the machine's default if it is not. A payer is compared whole.
export function payerDifferences(payer: string, projects: { projectId: string; root: string; executor: string; billingSource: string | null }[], machine: { executor: string; billingSource: string } | null, agent: LoginAgent = CLAUDE_CODE): LoginPayerDifference[] {
  const found: LoginPayerDifference[] = [];
  for (const p of projects) {
    if (p.executor !== agent || p.billingSource === null || p.billingSource === payer) continue;
    found.push({ kind: 'project', projectId: p.projectId, root: p.root, agreed: p.billingSource });
  }
  if (machine !== null && machine.executor === agent && machine.billingSource !== payer) found.push({ kind: 'machine', projectId: null, root: null, agreed: machine.billingSource });
  return found;
}

function differencesInStore(db: Database, payer: string, agent: LoginAgent): LoginPayerDifference[] {
  const projects = latestChoicesOfProjects(db).map((c) => ({ projectId: c.projectId, root: c.root, executor: c.executor, billingSource: c.settings?.billingSource ?? null }));
  const machine = latestMachineSettings(db);
  const own = machine?.executor != null && machine.settings !== null ? { executor: machine.executor, billingSource: machine.settings.billingSource } : null;
  return payerDifferences(payer, projects, own, agent);
}

// The longest time one call of Claude Code may take under any agreement on this machine: the projects' choices and the
// machine's default (the setting `--call-timeout`). A running call ends by then, so a wanted exchange waits no longer.
export function longestCallSeconds(db: Database, agent: LoginAgent = CLAUDE_CODE): number {
  const seconds = latestChoicesOfProjects(db)
    .filter((c) => c.executor === agent)
    .map((c) => c.settings?.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS);
  const machine = latestMachineSettings(db);
  if (machine?.executor === agent) seconds.push(machine.settings?.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS);
  return seconds.length === 0 ? DEFAULT_CALL_TIMEOUT_SECONDS : Math.max(...seconds);
}

// --- The repair of the files at the service's start ------------------------------------------------------

export type Repaired = 'nothing' | 'restored' | 'finished' | 'cleared' | 'completed' | 'abandoned';

// What a service that ended in the middle of an exchange left. Run at the start, before the place of the login is checked.
// One function for the four states:
//   `former` and no login in its own place: the first rename was made. The former is put back, the new login cleared, and
//     the exchange recorded as failed.
//   `former` and a login: both renames were made. The former is deleted; the exchange is recorded as renamed and left open.
//   a login in the new place and no `former`: no rename was made. It is cleared, and a recorded exchange has failed.
//   nothing in the new place, a login in its own, an exchange recorded and not finished: it was made. Recorded as renamed and
//     left open: its orders are retried after the engine has started, and the retries close it (finishExchange).
// (Also: nothing in the new place and no login at all, with an exchange open: it has failed.) A finished exchange is never
// changed. Whatever else lies in the new place is cleared: at the start no reservation holds it.
export function repairLoginExchange(db: Database, loginDir: string, newPlace: string, now: () => string, agent: LoginAgent = CLAUDE_CODE): Repaired {
  const former = join(newPlace, 'former');
  const fresh = join(newPlace, 'login');
  const hasFormer = kindOf(former) !== 'none';
  const hasFresh = kindOf(fresh) !== 'none';
  const hasLogin = kindOf(loginDir) !== 'none';
  const open = openExchange(db, agent);
  const finish = (_done: false, reason: string): void => {
    if (open === undefined) return;
    transaction(db, () => markFailed(db, open.exchangeId, now(), reason));
  };
  // The exchange was made: it is recorded as renamed and stays open. The orders that waited are retried after the engine has
  // started, and the record is closed with those retries (finishExchange), so that no later start retries them again.
  const renamed = (): void => {
    if (open !== undefined) transaction(db, () => markRenamed(db, open.exchangeId));
  };
  if (hasFormer && !hasLogin) {
    renameSync(former, loginDir);
    clearNewPlace(newPlace);
    finish(false, 'The service ended after the first rename: the former login was put back.');
    return 'restored';
  }
  if (hasFormer) {
    rmSync(former, { recursive: true, force: true });
    clearNewPlace(newPlace);
    renamed();
    return 'finished';
  }
  if (hasFresh) {
    clearNewPlace(newPlace);
    finish(false, 'The service ended before any rename: the new login was cleared.');
    return 'cleared';
  }
  const placed = kindOf(newPlace) !== 'none';
  if (placed) clearNewPlace(newPlace);
  if (open !== undefined) {
    if (hasLogin) {
      renamed();
      return 'completed';
    }
    finish(false, 'The service ended with no login in place: the exchange was not made.');
    return 'abandoned';
  }
  return 'nothing';
}

// --- The orders go on -----------------------------------------------------------------------------------

// The orders that waited for the sign-in go on, and the record of the exchange is closed, in one database transaction: the
// record changes from renamed to done only together with the retries, and the retries are made only while it says renamed.
// So a service that ends before the commit retries them at the next start, and one that ends after it finds the record done
// and retries nothing. Inside the transaction: the hold on the login is lifted, each order's blocks end by the person, its
// state moves on, and the `shadow` conclusions beside are marked (src/engine/login-retries.ts). Outside it: the engine is
// asked to go on with the orders (`kick`), which only starts their work, and the log. Null where no exchange is open (at a start: none that the repair left renamed).
export function finishExchange(db: Database, now: () => string, log: (message: string) => void, options: { onlyRenamed?: boolean; via?: string | null; agent?: LoginAgent } = {}): ({ exchangeId: string } & SignInRetries) | null {
  const open = openExchange(db, options.agent ?? CLAUDE_CODE);
  if (open === undefined || (options.onlyRenamed === true && open.state !== 'renamed')) return null;
  return transaction(db, () => {
    markRenamed(db, open.exchangeId);
    const retried = retryBySignIn(db, open.who, now(), log, options.via ?? null, open.agent);
    markDone(db, open.exchangeId, now());
    return { exchangeId: open.exchangeId, ...retried };
  });
}

// --- The exchange ----------------------------------------------------------------------------------------

export interface ExchangerDeps {
  agent?: LoginAgent;
  db: Database;
  now: () => string;
  log: (message: string) => void;
  // The login's own place, or null where it is refused (its reason is in `refused`).
  loginDir: string | null;
  refused: string | null;
  turns: Turns;
  // The program to sign in with.
  program: () => Promise<string | null>;
  // The program asked, with the place named, whether it is signed in and who pays.
  probe: (dir: string) => Promise<ClaudeCodeHost>;
  // After how long without a question the reservation lapses.
  lapseMs: number;
  // Sets a timer and returns the way to cancel it; a test supplies its own.
  schedule?: (fn: () => void, ms: number) => () => void;
  // Ends the service on purpose between two steps, in a test.
  fault?: (point: ExchangePoint) => void;
  deviceOf?: (path: string) => number;
  // How long a wanted exchange may wait for the programs that run: the longest time one call of Claude Code may take.
  boundMs: () => number;
  // The engine goes on with an order that was retried (its work starts; nothing of the retry is written there).
  kick?: (orderId: string) => void;
  // Whether a sign-out holds the login: only one of the two may hold it at a time.
  otherHeld?: () => boolean;
}

type Reservation = {
  id: string;
  place: string;
  dir: string;
  // The payer the check found, once it did.
  checked: string | null;
  state: 'holds' | 'done' | 'ended';
  // The exchange is wanted and waits for the programs that run; what it was asked with.
  waiting: { payer: string; requester: string | null; via: string | null } | null;
  // Stops the timer of the bound.
  cancelBound: () => void;
  reason: string | null;
  // The orders that went on and those that could not, once the exchange is done.
  went: LoginRetried[];
  failed: LoginRetryFailed[];
  cancel: () => void;
};

const realSchedule = (fn: () => void, ms: number): (() => void) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

export class LoginExchanger {
  private current: Reservation | undefined;
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly deps: ExchangerDeps;

  constructor(deps: ExchangerDeps) {
    this.deps = deps;
    this.schedule = deps.schedule ?? realSchedule;
  }

  private get agent(): LoginAgent { return this.deps.agent ?? CLAUDE_CODE; }
  private get label(): string { return this.agent === CLAUDE_CODE ? 'Claude Code' : 'Codex CLI'; }

  // Whether a sign-in holds the new place (reserved, or waiting for the exchange).
  isHeld(): boolean {
    return this.current?.state === 'holds';
  }

  // Makes the new place anew, and reserves it for this command.
  async prepare(): Promise<LoginPrepareResult> {
    const { loginDir } = this.deps;
    if (loginDir === null) throw new VigivelaError('executor_unavailable', this.deps.refused ?? `Vigivela's login for ${this.label} cannot be kept here.`);
    if (this.isHeld()) {
      throw new VigivelaError('claim_conflict', 'Another "vigivela login" holds the new place. Wait for it to end, or break it off.');
    }
    if (this.deps.otherHeld?.() === true) throw new VigivelaError('claim_conflict', LOGOUT_HOLDS);
    const made = makeNewPlace(loginDir, this.deps.deviceOf === undefined ? {} : { deviceOf: this.deps.deviceOf });
    if (!made.ok) throw new VigivelaError('unsafe_directory', made.reason);
    const reservation: Reservation = { id: newId('lgr'), place: made.place, dir: made.dir, checked: null, state: 'holds', waiting: null, cancelBound: () => {}, reason: null, went: [], failed: [], cancel: () => {} };
    this.current = reservation;
    this.keepAlive(reservation);
    return { schemaVersion: SCHEMA_VERSION, reservation: reservation.id, dir: made.dir, program: await this.deps.program(), lapseSeconds: this.deps.lapseMs / 1000 };
  }

  // Checks the new login, and says who pays and which agreements differ.
  async check(id: string): Promise<LoginCheckResult> {
    const held = this.held(id);
    const files = checkNewLogin(held.place, this.agent);
    if (!files.ok) throw new VigivelaError('executor_unavailable', files.reason);
    const host = await this.deps.probe(held.dir);
    this.held(id);
    if (host.status !== 'ready' || host.billingSource === null) {
      throw new VigivelaError('executor_unavailable', host.status === 'login_required' ? `${this.label} says it is not signed in with the new login.` : (host.detail ?? `${this.label} did not answer as expected with the new login.`));
    }
    held.checked = host.billingSource;
    const first = this.deps.loginDir === null || kindOf(this.deps.loginDir) === 'none';
    return { schemaVersion: SCHEMA_VERSION, payer: host.billingSource, differing: differencesInStore(this.deps.db, host.billingSource, this.agent), first };
  }

  // The exchange is wanted, with the payer the owner saw. Where no Claude Code program runs it is made at once. Otherwise every
  // new start and every look outside a turn is held, and the exchange is made in the step in which the last program ends
  // (Turns.want); the held starts and looks go on after it. `exchange` says which. The wait ends at the bound, at a cancel and
  // at a lapse, as a break-off does: the new place is cleared and the held go on.
  replace(id: string, payer: string, requester: string | null, via: string | null = null): LoginReplaceResult {
    const held = this.held(id);
    const loginDir = this.deps.loginDir;
    if (loginDir === null) throw new VigivelaError('executor_unavailable', this.deps.refused ?? `Vigivela's login for ${this.label} cannot be kept here.`);
    if (held.checked === null) throw new VigivelaError('invalid_request', 'The new login was not checked yet: ask login.check first.');
    if (payer !== held.checked) throw new VigivelaError('invalid_request', 'The payer is not the one the check found. Nothing was changed; check again.');
    const check = checkNewLogin(held.place, this.agent);
    if (!check.ok) throw new VigivelaError('executor_unavailable', check.reason);
    if (held.waiting !== null) return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
    const { turns } = this.deps;
    if (turns.quiet()) {
      this.make(held, loginDir, payer, requester, via);
      return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
    }
    held.waiting = { payer, requester, via };
    held.cancelBound = this.schedule(() => {
      if (held.state !== 'holds' || held.waiting === null) return;
      const seconds = Math.round(this.deps.boundMs() / 1000);
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the exchange waited too long for the programs that run');
      this.end(held, 'ended', `${this.label} programs were still running after ${seconds} seconds, the longest one call may take, so the login was not exchanged. Nothing was changed: the former login is in force. Sign in again when they have ended.`);
    }, this.deps.boundMs());
    // Called in the step in which the last turn ends: nothing can start between this and the renames below, which do not yield.
    turns.want(() => {
      if (held.state !== 'holds' || held.waiting === null) {
        turns.release();
        return;
      }
      try {
        this.make(held, loginDir, payer, requester, via);
      } catch {
        // The reservation says how it ended (`exchange`), as it does for the one made at once.
      }
    });
    return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
  }

  // The exchange itself, made with no step that yields: no turn can begin in between.
  private make(held: Reservation, loginDir: string, payer: string, requester: string | null, via: string | null): void {
    const check = checkNewLogin(held.place, this.agent);
    if (!check.ok) {
      this.end(held, 'ended', check.reason);
      throw new VigivelaError('executor_unavailable', check.reason);
    }
    const who = `person:${requester ?? 'unknown'}`;
    const at = (point: ExchangePoint): void => this.deps.fault?.(point);
    const id2 = transaction(this.deps.db, () => insertWanted(this.deps.db, { who, payer, at: this.deps.now(), agent: this.agent }));
    try {
      at('after_record');
      const hadLogin = kindOf(loginDir) !== 'none';
      if (hadLogin) renameSync(loginDir, join(held.place, 'former'));
      at('after_first_rename');
      renameSync(held.dir, loginDir);
      at('after_second_rename');
      rmSync(join(held.place, 'former'), { recursive: true, force: true });
      at('after_delete');
      const closed = finishExchange(this.deps.db, this.deps.now, this.deps.log, { via, agent: this.agent });
      held.went = closed?.went ?? [];
      held.failed = closed?.failed ?? [];
      clearNewPlace(held.place);
    } catch (error) {
      // A step failed: the same repair as at a start puts the files in order. Where both renames were made the new login is in
      // force (and the exchange counts as made); otherwise the former is.
      this.deps.log(`${this.agent === CLAUDE_CODE ? 'claude' : 'codex'} login: the exchange could not be made: ${(error as NodeJS.ErrnoException).code ?? 'error'}`);
      let repaired: Repaired | null = null;
      try {
        repaired = repairLoginExchange(this.deps.db, loginDir, held.place, this.deps.now, this.agent);
      } catch {
        this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the files could not be put in order; the next start repairs them');
      }
      const newInForce = repaired === 'finished' || repaired === 'completed';
      if (newInForce) {
        // The record was left open by the repair: the orders go on now, if they can, or at the next start.
        try {
          const closed = finishExchange(this.deps.db, this.deps.now, this.deps.log, { via, agent: this.agent });
          held.went = closed?.went ?? [];
          held.failed = closed?.failed ?? [];
        } catch {
          this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the orders that waited could not be retried now; the next start retries them');
        }
        this.kickAll(held.went);
        this.end(held, 'done', null);
        throw new VigivelaError('internal', 'A step after the renames failed, but the new login is in force. Nothing more is needed.');
      }
      const words = repaired === null ? 'The files could not be put in order; the next start of the service does so.' : 'The former login is in force.';
      this.end(held, 'ended', `The exchange could not be made. ${words}`);
      throw new VigivelaError('internal', `The exchange could not be made. ${words} Nothing of it was changed.`);
    }
    this.deps.log(`${this.agent === CLAUDE_CODE ? 'claude' : 'codex'} login: exchanged; ${held.went.length} order(s) went on`);
    this.kickAll(held.went);
    this.end(held, 'done', null);
  }

  // The state of the reservation; asking keeps it alive.
  exchange(id: string): LoginExchangeState {
    const r = this.current;
    if (r === undefined || r.id !== id) throw new VigivelaError('claim_obsolete', 'That sign-in is not held any more (it lapsed or was ended). Run "vigivela login" again.');
    if (r.state === 'holds') {
      this.keepAlive(r);
      if (r.waiting !== null) return { schemaVersion: SCHEMA_VERSION, state: 'waits', running: whatRuns(this.deps.turns) };
      return { schemaVersion: SCHEMA_VERSION, state: 'holds' };
    }
    return r.state === 'done' ? { schemaVersion: SCHEMA_VERSION, state: 'done', orders: r.went, failed: r.failed } : { schemaVersion: SCHEMA_VERSION, state: 'ended', reason: r.reason ?? 'The sign-in ended.' };
  }

  // Breaking the command off: nothing changes and the new place is cleared. Safe to ask twice.
  cancel(id: string): LoginCancelResult {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds') return { schemaVersion: SCHEMA_VERSION, cancelled: false };
    this.end(r, 'ended', 'The sign-in was broken off.');
    return { schemaVersion: SCHEMA_VERSION, cancelled: true };
  }

  // The service stops: what is held is cleared.
  stop(): void {
    const r = this.current;
    if (r?.state === 'holds') this.end(r, 'ended', 'The service stopped.');
  }

  private kickAll(orders: LoginRetried[]): void {
    for (const o of orders) this.deps.kick?.(o.orderId);
  }

  private held(id: string): Reservation {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds') throw new VigivelaError('claim_obsolete', 'That sign-in is not held any more (it lapsed or was ended). Run "vigivela login" again.');
    return r;
  }

  private keepAlive(r: Reservation): void {
    r.cancel();
    r.cancel = this.schedule(() => {
      if (r.state !== 'holds') return;
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the reservation lapsed');
      this.end(r, 'ended', `The reservation lapsed: no question came for ${this.deps.lapseMs / 1000} seconds.`);
    }, this.deps.lapseMs);
  }

  private end(r: Reservation, state: 'done' | 'ended', reason: string | null): void {
    r.cancel();
    r.cancel = () => {};
    r.cancelBound();
    r.cancelBound = () => {};
    // A wait for the programs ends with the reservation, however it ends: the starts and looks that were held go on.
    if (r.waiting !== null) {
      r.waiting = null;
      this.deps.turns.release();
    }
    r.state = state;
    r.reason = reason;
    try {
      clearNewPlace(r.place);
    } catch {
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the new place could not be cleared; the next start or the next sign-in clears it');
    }
  }
}

// What runs, in words that name no login: from the turns the service holds.
function whatRuns(turns: Turns): string[] {
  const snap = turns.snapshot();
  const words = snap.turns.map((t) => `${t.kind}${t.orderId === null ? '' : ` of order ${t.orderId}`}`);
  const renewals = turns.renewalsRunning();
  if (renewals > 0) words.push(renewals === 1 ? 'a renewal of the login' : `${renewals} renewals of the login`);
  if (snap.outside.look > 0) words.push('a look at the login');
  return words;
}

// --- `vigivela logout`: the sign-out of Vigivela's own login ---------------------------------------------------

// The open orders of the projects whose chosen executor is Claude Code on a subscription: after a sign-out they wait for a login.
export function openOrdersOnSubscription(db: Database, agent: LoginAgent = CLAUDE_CODE): LoginRetried[] {
  const projects = new Map(latestChoicesOfProjects(db).filter((c) => c.executor === agent && (c.settings?.billingSource ?? '').startsWith('subscription:')).map((c) => [c.projectId as string, c]));
  const found: LoginRetried[] = [];
  for (const orderId of listOpenOrderIds(db)) {
    const row = getOrderById(db, orderId);
    const project = row === undefined ? undefined : projects.get(row.projectId);
    if (row !== undefined && project !== undefined) found.push({ orderId, projectId: row.projectId, root: project.root });
  }
  return found;
}

const LOGOUT_HOLDS = 'Another "vigivela logout" holds the sign-out. Wait for it to end, or break it off.';

export interface LogoutDeps {
  agent?: LoginAgent;
  // Whether a sign-in holds the login: only one of the two may hold it at a time.
  otherHeld?: () => boolean;
  db: Database;
  log: (message: string) => void;
  // The login's own place, or null where it is refused (its reason is in `refused`).
  loginDir: string | null;
  refused: string | null;
  turns: Turns;
  // The program to sign out with.
  program: () => Promise<string | null>;
  // The program's own sign-out, run with the login's place as its configuration directory and nothing else. True when it ended with 0.
  signOut: (program: string, dir: string) => Promise<boolean>;
  lapseMs: number;
  schedule?: (fn: () => void, ms: number) => () => void;
  boundMs: () => number;
}

type LogoutReservation = {
  id: string;
  program: string | null;
  state: 'holds' | 'done' | 'ended';
  // The sign-out is wanted and waits for the programs that run.
  waiting: boolean;
  // The program's sign-out has begun: it can no more be given up.
  signing: boolean;
  cancelBound: () => void;
  cancel: () => void;
  reason: string | null;
};

// The sign-out of the login, in the same waiting as the exchange: every new start and look outside a turn is held, and in the
// step in which the last program ends the program's own sign-out begins (Turns.want). The holds last until it has ended, so
// nothing starts between the quiet moment and the end of the sign-out. The wait ends at the bound, at a cancel and at a lapse and
// changes nothing; once the sign-out has begun it cannot be given up.
export class LogoutRunner {
  private current: LogoutReservation | undefined;
  private readonly schedule: (fn: () => void, ms: number) => () => void;
  private readonly deps: LogoutDeps;

  constructor(deps: LogoutDeps) {
    this.deps = deps;
    this.schedule = deps.schedule ?? realSchedule;
  }

  private get agent(): LoginAgent { return this.deps.agent ?? CLAUDE_CODE; }
  private get label(): string { return this.agent === CLAUDE_CODE ? 'Claude Code' : 'Codex CLI'; }

  // Whether a sign-out is reserved or under way.
  isHeld(): boolean {
    return this.current?.state === 'holds';
  }

  async prepare(): Promise<LogoutPrepareResult> {
    if (this.deps.loginDir === null) throw new VigivelaError('executor_unavailable', this.deps.refused ?? `Vigivela's login for ${this.label} cannot be kept here.`);
    if (this.isHeld()) throw new VigivelaError('claim_conflict', LOGOUT_HOLDS);
    if (this.deps.otherHeld?.() === true) throw new VigivelaError('claim_conflict', 'Another "vigivela login" holds the new place. Wait for it to end, or break it off.');
    // Held from this step on, before the program is looked for, so that a login asked for meanwhile is refused.
    const r: LogoutReservation = { id: newId('lgo'), program: null, state: 'holds', waiting: false, signing: false, cancelBound: () => {}, cancel: () => {}, reason: null };
    this.current = r;
    this.keepAlive(r);
    const program = await this.deps.program();
    r.program = program;
    return { schemaVersion: SCHEMA_VERSION, reservation: r.id, program, orders: openOrdersOnSubscription(this.deps.db, this.agent), lapseSeconds: this.deps.lapseMs / 1000 };
  }

  run(id: string): LogoutRunResult {
    const r = this.held(id);
    const dir = this.deps.loginDir;
    if (dir === null) throw new VigivelaError('executor_unavailable', this.deps.refused ?? `Vigivela's login for ${this.label} cannot be kept here.`);
    if (r.program === null) throw new VigivelaError('executor_unavailable', `${this.label} is not installed for the service, so it cannot be signed out.`);
    if (r.waiting) return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
    const program = r.program;
    r.waiting = true;
    r.cancelBound = this.schedule(() => {
      if (r.state !== 'holds' || r.signing) return;
      const seconds = Math.round(this.deps.boundMs() / 1000);
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' logout: the sign-out waited too long for the programs that run');
      this.end(r, 'ended', `${this.label} programs were still running after ${seconds} seconds, the longest one call may take, so the login was not cleared. Nothing was changed: the login is in force. Sign out again when they have ended.`);
    }, this.deps.boundMs());
    // Called in the step in which the last turn ends (at once where none runs): nothing can start before `release`.
    this.deps.turns.want(() => {
      if (r.state !== 'holds' || !r.waiting) {
        this.deps.turns.release();
        return;
      }
      r.signing = true;
      r.cancelBound();
      r.cancelBound = () => {};
      this.deps.signOut(program, dir).then(
        (ok) => this.settle(r, ok),
        () => this.settle(r, false),
      );
    });
    return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
  }

  private settle(r: LogoutReservation, ok: boolean): void {
    this.deps.log(ok ? (this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' logout: signed out' : (this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' logout: the program\'s sign-out did not finish');
    // The holds end with the sign-out, whatever came of it.
    this.end(r, ok ? 'done' : 'ended', ok ? null : 'The sign-out did not finish. "vigivela doctor" shows whether the login still works.');
  }

  state(id: string): LogoutState {
    const r = this.current;
    if (r === undefined || r.id !== id) throw new VigivelaError('claim_obsolete', 'That sign-out is not held any more (it lapsed or was ended). Run "vigivela logout" again.');
    if (r.state === 'holds') {
      this.keepAlive(r);
      if (r.waiting) return { schemaVersion: SCHEMA_VERSION, state: 'waits', running: r.signing ? [] : whatRuns(this.deps.turns) };
      return { schemaVersion: SCHEMA_VERSION, state: 'holds' };
    }
    return r.state === 'done' ? { schemaVersion: SCHEMA_VERSION, state: 'done' } : { schemaVersion: SCHEMA_VERSION, state: 'ended', reason: r.reason ?? 'The sign-out ended.' };
  }

  cancel(id: string): LogoutCancelResult {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds' || r.signing) return { schemaVersion: SCHEMA_VERSION, cancelled: false };
    this.end(r, 'ended', 'The sign-out was broken off.');
    return { schemaVersion: SCHEMA_VERSION, cancelled: true };
  }

  stop(): void {
    const r = this.current;
    if (r?.state === 'holds' && !r.signing) this.end(r, 'ended', 'The service stopped.');
  }

  private held(id: string): LogoutReservation {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds') throw new VigivelaError('claim_obsolete', 'That sign-out is not held any more (it lapsed or was ended). Run "vigivela logout" again.');
    return r;
  }

  private keepAlive(r: LogoutReservation): void {
    r.cancel();
    r.cancel = this.schedule(() => {
      if (r.state !== 'holds' || r.signing) return;
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' logout: the reservation lapsed');
      this.end(r, 'ended', `The reservation lapsed: no question came for ${this.deps.lapseMs / 1000} seconds.`);
    }, this.deps.lapseMs);
  }

  private end(r: LogoutReservation, state: 'done' | 'ended', reason: string | null): void {
    r.cancel();
    r.cancel = () => {};
    r.cancelBound();
    r.cancelBound = () => {};
    if (r.waiting) {
      r.waiting = false;
      this.deps.turns.release();
    }
    r.state = state;
    r.reason = reason;
  }
}
