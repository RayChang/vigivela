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
import { retryBySignIn, type ExchangeAct, type SignInRetries } from '../engine/login-retries.ts';
import type { Turns } from '../engine/turns.ts';
import { MOST_TIMES_THE_LIMIT } from '../executor/adapter.ts';
import { privateCodexAuth } from '../executor/codex-login.ts';
import type { ClaudeCodeHost } from '../executor/claude-code.ts';
import { transaction, type Database } from '../store/database.ts';
import { getOrderById, listOpenOrderIds } from '../store/orders.ts';
import { insertEntry } from '../store/journal.ts';
import { insertWanted, markDone, markFailed, markRenamed, openExchange, type LoginAgent, type Waited } from '../store/login-exchanges.ts';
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

// The longest time one call of an agent may take under any agreement on this machine: the projects' choices and the
// machine's default (the setting `--call-timeout`), doubled, since some calls are given twice the time
// (src/executor/adapter.ts). A running call ends by then, so a wanted exchange waits no longer.
export function longestCallSeconds(db: Database, agent: LoginAgent = CLAUDE_CODE): number {
  const seconds = latestChoicesOfProjects(db)
    .filter((c) => c.executor === agent)
    .map((c) => c.settings?.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS);
  const machine = latestMachineSettings(db);
  if (machine?.executor === agent) seconds.push(machine.settings?.callTimeoutSeconds ?? DEFAULT_CALL_TIMEOUT_SECONDS);
  return MOST_TIMES_THE_LIMIT * (seconds.length === 0 ? DEFAULT_CALL_TIMEOUT_SECONDS : Math.max(...seconds));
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
//
// The act of the retries (the audit trail, slice 4): the entry of the `login.replace` act that wanted the exchange
// (`actId`, with the interface it came through), or, where the service finishes an exchange at its start (`repair`), the
// entry `login.repaired` that is written here first, inside the same transaction, naming the exchange. The retries then name
// that entry, and the person's act is one step away through the exchange's own `act_id`.
export function finishExchange(db: Database, now: () => string, log: (message: string) => void, options: { onlyRenamed?: boolean; via?: string | null; actId?: string | null; repair?: boolean; agent?: LoginAgent } = {}): ({ exchangeId: string } & SignInRetries) | null {
  const open = openExchange(db, options.agent ?? CLAUDE_CODE);
  if (open === undefined || (options.onlyRenamed === true && open.state !== 'renamed')) return null;
  return transaction(db, () => {
    markRenamed(db, open.exchangeId);
    let act: ExchangeAct = { actId: options.actId ?? null, via: options.via ?? null };
    if (options.repair === true) {
      const entryId = newId('jnl');
      insertEntry(db, { entryId, at: now(), kind: 'login.repaired', actor: 'service', caller: null, projectId: null, orderId: null, outcome: 'done', code: null, message: null, payload: { agent: open.agent, exchangeId: open.exchangeId } });
      act = { actId: entryId, via: null };
    }
    const retried = retryBySignIn(db, open.who, now(), log, act, open.agent);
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
  // The keyed fingerprint of the account a host found ready was signed in to (decision 4 of the audit trail); null where none.
  fingerprintOf?: (host: ClaudeCodeHost) => string | null;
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
  // What the check knew of the login in force before (the plan, and the keyed fingerprint of its account), and the keyed
  // fingerprint of the account of the new login. Null where the check did not get so far or the program did not say.
  before: { payer: string | null; fingerprint: string | null } | null;
  fingerprintAfter: string | null;
  // The wait for the programs that run: when it began (ms), the calls it waited for, and, once it has ended, how it came out.
  waitStartMs: number | null;
  waitCalls: string[];
  waitedFrozen: Waited | null;
  // The row of the exchange, once it was made.
  exchangeId: string | null;
  // How the sign-in ended, why (where the service ended it itself), and whether the act that ends it has told so already.
  endedBy: 'service' | 'cancel' | 'stop' | null;
  ending: string | null;
  reported: boolean;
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
    const reservation: Reservation = { id: newId('lgr'), place: made.place, dir: made.dir, checked: null, before: null, fingerprintAfter: null, waitStartMs: null, waitCalls: [], waitedFrozen: null, exchangeId: null, endedBy: null, ending: null, reported: false, state: 'holds', waiting: null, cancelBound: () => {}, reason: null, went: [], failed: [], cancel: () => {} };
    this.current = reservation;
    this.keepAlive(reservation);
    return { schemaVersion: SCHEMA_VERSION, reservation: reservation.id, dir: made.dir, program: await this.deps.program(), lapseSeconds: this.deps.lapseMs / 1000 };
  }

  // Checks the new login, and says who pays and which agreements differ.
  async check(id: string): Promise<LoginCheckResult> {
    const held = this.held(id);
    // The login in force is looked at once, as any other look, for the record of the exchange (the plan and the keyed
    // fingerprint before). A renewal between this check and the exchange could change the login in force; it keeps the
    // account, so the fingerprint taken here stands. Nothing of the login file is read. It is looked at first, so that a
    // check that fails still leaves what was known of the login in force.
    held.before = await this.lookAtLoginInForce();
    this.held(id);
    const files = checkNewLogin(held.place, this.agent);
    if (!files.ok) throw new VigivelaError('executor_unavailable', files.reason);
    const host = await this.deps.probe(held.dir);
    this.held(id);
    if (host.status !== 'ready' || host.billingSource === null) {
      throw new VigivelaError('executor_unavailable', host.status === 'login_required' ? `${this.label} says it is not signed in with the new login.` : (host.detail ?? `${this.label} did not answer as expected with the new login.`));
    }
    held.fingerprintAfter = this.deps.fingerprintOf?.(host) ?? null;
    held.checked = host.billingSource;
    const first = this.deps.loginDir === null || kindOf(this.deps.loginDir) === 'none';
    return { schemaVersion: SCHEMA_VERSION, payer: host.billingSource, differing: differencesInStore(this.deps.db, host.billingSource, this.agent), first };
  }

  // The exchange is wanted, with the payer the owner saw. Where no Claude Code program runs it is made at once. Otherwise every
  // new start and every look outside a turn is held, and the exchange is made in the step in which the last program ends
  // (Turns.want); the held starts and looks go on after it. `exchange` says which. The wait ends at the bound, at a cancel and
  // at a lapse, as a break-off does: the new place is cleared and the held go on.
  replace(id: string, payer: string, requester: string | null, act: ExchangeAct = { actId: null, via: null }): LoginReplaceResult {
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
      this.make(held, loginDir, payer, requester, act);
      return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
    }
    held.waiting = { payer, requester, via: act.via };
    held.waitStartMs = this.nowMs();
    held.waitCalls = whatRuns(turns);
    held.cancelBound = this.schedule(() => {
      if (held.state !== 'holds' || held.waiting === null) return;
      const seconds = Math.round(this.deps.boundMs() / 1000);
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the exchange waited too long for the programs that run');
      this.end(held, 'ended', `${this.label} programs were still running after ${seconds} seconds, the longest one call may take, so the login was not exchanged. Nothing was changed: the former login is in force. Sign in again when they have ended.`, 'service', 'wait_bound');
    }, this.deps.boundMs());
    // Called in the step in which the last turn ends: nothing can start between this and the renames below, which do not yield.
    turns.want(() => {
      if (held.state !== 'holds' || held.waiting === null) {
        turns.release();
        return;
      }
      try {
        this.make(held, loginDir, payer, requester, act);
      } catch {
        // The reservation says how it ended (`exchange`), as it does for the one made at once.
      }
    });
    return { schemaVersion: SCHEMA_VERSION, state: 'wanted' };
  }

  // The exchange itself, made with no step that yields: no turn can begin in between.
  private make(held: Reservation, loginDir: string, payer: string, requester: string | null, act: ExchangeAct): void {
    const check = checkNewLogin(held.place, this.agent);
    if (!check.ok) {
      this.end(held, 'ended', check.reason, 'service', 'exchange_failed');
      throw new VigivelaError('executor_unavailable', check.reason);
    }
    const who = `person:${requester ?? 'unknown'}`;
    const at = (point: ExchangePoint): void => this.deps.fault?.(point);
    // The facts of the exchange are written with its row, which cannot change once it is finished.
    const id2 = transaction(this.deps.db, () =>
      insertWanted(this.deps.db, {
        who,
        payer,
        at: this.deps.now(),
        agent: this.agent,
        actId: act.actId,
        payerBefore: held.before?.payer ?? null,
        fingerprintBefore: held.before?.fingerprint ?? null,
        fingerprintAfter: held.fingerprintAfter,
        waited: this.waitedOf(held) ?? { calls: [], ms: 0 },
      }),
    );
    held.exchangeId = id2;
    try {
      at('after_record');
      const hadLogin = kindOf(loginDir) !== 'none';
      if (hadLogin) renameSync(loginDir, join(held.place, 'former'));
      at('after_first_rename');
      renameSync(held.dir, loginDir);
      at('after_second_rename');
      rmSync(join(held.place, 'former'), { recursive: true, force: true });
      at('after_delete');
      const closed = finishExchange(this.deps.db, this.deps.now, this.deps.log, { via: act.via, actId: act.actId, agent: this.agent });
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
          const closed = finishExchange(this.deps.db, this.deps.now, this.deps.log, { via: act.via, actId: act.actId, agent: this.agent });
          held.went = closed?.went ?? [];
          held.failed = closed?.failed ?? [];
        } catch {
          this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the orders that waited could not be retried now; the next start retries them');
        }
        this.kickAll(held.went);
        this.end(held, 'done', null, 'service');
        throw new VigivelaError('internal', 'A step after the renames failed, but the new login is in force. Nothing more is needed.');
      }
      const words = repaired === null ? 'The files could not be put in order; the next start of the service does so.' : 'The former login is in force.';
      this.end(held, 'ended', `The exchange could not be made. ${words}`, 'service', 'exchange_failed');
      throw new VigivelaError('internal', `The exchange could not be made. ${words} Nothing of it was changed.`);
    }
    this.deps.log(`${this.agent === CLAUDE_CODE ? 'claude' : 'codex'} login: exchanged; ${held.went.length} order(s) went on`);
    this.kickAll(held.went);
    this.end(held, 'done', null, 'service');
  }

  // The state of the reservation; asking keeps it alive.
  exchange(id: string): LoginExchangeState {
    const r = this.current;
    if (r === undefined || r.id !== id) throw new VigivelaError('claim_obsolete', 'That sign-in is not held any more (it lapsed or was ended). Run "vigivela login" again.');
    if (r.state === 'holds') {
      this.keepAlive(r);
      if (r.waiting !== null) {
        const running = whatRuns(this.deps.turns);
        for (const call of running) if (!r.waitCalls.includes(call)) r.waitCalls.push(call);
        return { schemaVersion: SCHEMA_VERSION, state: 'waits', running };
      }
      return { schemaVersion: SCHEMA_VERSION, state: 'holds' };
    }
    return r.state === 'done' ? { schemaVersion: SCHEMA_VERSION, state: 'done', orders: r.went, failed: r.failed } : { schemaVersion: SCHEMA_VERSION, state: 'ended', reason: r.reason ?? 'The sign-in ended.' };
  }

  // Breaking the command off: nothing changes and the new place is cleared. Safe to ask twice.
  cancel(id: string): LoginCancelResult {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds') return { schemaVersion: SCHEMA_VERSION, cancelled: false };
    this.end(r, 'ended', 'The sign-in was broken off.', 'cancel');
    return { schemaVersion: SCHEMA_VERSION, cancelled: true };
  }

  // The service stops: what is held is cleared. Nothing answers the person then, and the stop is an entry of its own.
  stop(): void {
    const r = this.current;
    if (r?.state === 'holds') this.end(r, 'ended', 'The service stopped.', 'stop');
  }

  // What the act that ends a sign-in is to keep of it (the audit trail, slice 4), once: where the exchange was made, its
  // row (the entries name it and nothing more, since the row holds the facts); where there is no row, the facts that stood
  // on the reservation, and, where the service ended it itself, why. `by` is the act: the person's cancel, or the poll that
  // answered `ended`. A poll after a cancel carries none, and nothing is told twice.
  takeFacts(id: string, by: 'cancel' | 'poll'): Record<string, unknown> {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state === 'holds') return {};
    if (r.exchangeId !== null) return { exchangeId: r.exchangeId };
    if (r.reported || r.state === 'done' || (by === 'poll' && r.endedBy !== 'service')) return {};
    r.reported = true;
    return {
      payerBefore: r.before?.payer ?? null,
      fingerprintBefore: r.before?.fingerprint ?? null,
      fingerprintAfter: r.fingerprintAfter,
      waited: this.waitedOf(r),
      ...(r.endedBy === 'service' ? { ending: r.ending } : {}),
    };
  }

  private nowMs(): number {
    return Date.parse(this.deps.now());
  }

  // What the exchange waited for, once it waited: the calls and the time since the wait began (or until it ended).
  private waitedOf(r: Reservation): Waited | null {
    if (r.waitedFrozen !== null) return r.waitedFrozen;
    if (r.waitStartMs === null) return null;
    return { calls: [...r.waitCalls], ms: Math.max(0, this.nowMs() - r.waitStartMs) };
  }

  // The login in force as a look: its plan as a label and its account as a keyed fingerprint, or nulls where there is none
  // or the program does not say. Only the program's status is asked; the login file is not read.
  private async lookAtLoginInForce(): Promise<{ payer: string | null; fingerprint: string | null }> {
    const dir = this.deps.loginDir;
    if (dir === null || kindOf(dir) === 'none') return { payer: null, fingerprint: null };
    try {
      const host = await this.deps.probe(dir);
      if (host.status !== 'ready') return { payer: null, fingerprint: null };
      return { payer: host.billingSource, fingerprint: this.deps.fingerprintOf?.(host) ?? null };
    } catch {
      return { payer: null, fingerprint: null };
    }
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
      this.end(r, 'ended', `The reservation lapsed: no question came for ${this.deps.lapseMs / 1000} seconds.`, 'service', 'lapsed');
    }, this.deps.lapseMs);
  }

  private end(r: Reservation, state: 'done' | 'ended', reason: string | null, by: 'service' | 'cancel' | 'stop', ending: string | null = null): void {
    r.cancel();
    r.cancel = () => {};
    r.cancelBound();
    r.cancelBound = () => {};
    // A wait for the programs ends with the reservation, however it ends: the starts and looks that were held go on.
    if (r.waiting !== null) {
      r.waitedFrozen = this.waitedOf(r);
      r.waiting = null;
      this.deps.turns.release();
    }
    r.state = state;
    r.reason = reason;
    r.endedBy = by;
    r.ending = ending;
    // The service's stop leaves no ending entry of its own: the stop is its record.
    if (by === 'stop') r.reported = true;
    try {
      clearNewPlace(r.place);
    } catch {
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' login: the new place could not be cleared; the next start or the next sign-in clears it');
    }
  }
}

// What runs, in words that name no login: from the turns the service holds.
// The payload of a sign-in's cancel: the command's own word is its `ending`; where the service had ended the sign-in
// first (the lapse, the bound) and no poll had reported it yet, the service's ending is kept beside it as
// `serviceEnding`, so that neither word is lost.
export function cancelFacts(ending: string | null, facts: Record<string, unknown>): Record<string, unknown> {
  const { ending: serviceEnding, ...rest } = facts;
  return { ending, ...rest, ...(serviceEnding !== undefined ? { serviceEnding } : {}) };
}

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
  // The login it removes is looked at once, as any other look, for the record of the sign-out (its plan and the keyed
  // fingerprint of its account); both are optional, and nulls are kept where they are absent or the program does not say.
  probe?: (dir: string) => Promise<ClaudeCodeHost>;
  fingerprintOf?: (host: ClaudeCodeHost) => string | null;
  // The time, for how long the sign-out waited.
  now?: () => string;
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
  // What the sign-out removes (the plan and the keyed fingerprint of the login in force), looked at in `prepare`.
  before: { payer: string | null; fingerprint: string | null } | null;
  // The wait for the programs that run, as the exchange keeps it.
  waitStartMs: number | null;
  waitCalls: string[];
  waitedFrozen: Waited | null;
  // How the sign-out ended, why (where the service ended it), and whether the act that ends it has told so already.
  endedBy: 'service' | 'cancel' | 'stop' | null;
  ending: string | null;
  reported: boolean;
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
    const r: LogoutReservation = { id: newId('lgo'), program: null, state: 'holds', waiting: false, signing: false, cancelBound: () => {}, cancel: () => {}, reason: null, before: null, waitStartMs: null, waitCalls: [], waitedFrozen: null, endedBy: null, ending: null, reported: false };
    this.current = r;
    this.keepAlive(r);
    const program = await this.deps.program();
    r.program = program;
    r.before = await this.lookAtLoginInForce();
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
    r.waitStartMs = this.nowMs();
    r.waitCalls = whatRuns(this.deps.turns);
    r.cancelBound = this.schedule(() => {
      if (r.state !== 'holds' || r.signing) return;
      const seconds = Math.round(this.deps.boundMs() / 1000);
      this.deps.log((this.agent === CLAUDE_CODE ? 'claude' : 'codex') + ' logout: the sign-out waited too long for the programs that run');
      this.end(r, 'ended', `${this.label} programs were still running after ${seconds} seconds, the longest one call may take, so the login was not cleared. Nothing was changed: the login is in force. Sign out again when they have ended.`, 'service', 'wait_bound');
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
    this.end(r, ok ? 'done' : 'ended', ok ? null : 'The sign-out did not finish. "vigivela doctor" shows whether the login still works.', 'service', ok ? null : 'sign_out_failed');
  }

  state(id: string): LogoutState {
    const r = this.current;
    if (r === undefined || r.id !== id) throw new VigivelaError('claim_obsolete', 'That sign-out is not held any more (it lapsed or was ended). Run "vigivela logout" again.');
    if (r.state === 'holds') {
      this.keepAlive(r);
      if (r.waiting) {
        const running = r.signing ? [] : whatRuns(this.deps.turns);
        for (const call of running) if (!r.waitCalls.includes(call)) r.waitCalls.push(call);
        return { schemaVersion: SCHEMA_VERSION, state: 'waits', running };
      }
      return { schemaVersion: SCHEMA_VERSION, state: 'holds' };
    }
    return r.state === 'done' ? { schemaVersion: SCHEMA_VERSION, state: 'done' } : { schemaVersion: SCHEMA_VERSION, state: 'ended', reason: r.reason ?? 'The sign-out ended.' };
  }

  cancel(id: string): LogoutCancelResult {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state !== 'holds' || r.signing) return { schemaVersion: SCHEMA_VERSION, cancelled: false };
    this.end(r, 'ended', 'The sign-out was broken off.', 'cancel');
    return { schemaVersion: SCHEMA_VERSION, cancelled: true };
  }

  stop(): void {
    const r = this.current;
    if (r?.state === 'holds' && !r.signing) this.end(r, 'ended', 'The service stopped.', 'stop');
  }

  // What the act that ends a sign-out is to keep of it (the audit trail, slice 4), once: the plan and the keyed fingerprint of
  // the login it removed, and what it waited for. `by` is the act: the person's cancel, or the poll that answered `done` or
  // `ended` after the service ended it. A poll after a cancel carries none, and nothing is told twice.
  takeFacts(id: string, by: 'cancel' | 'poll'): Record<string, unknown> {
    const r = this.current;
    if (r === undefined || r.id !== id || r.state === 'holds' || r.reported || (by === 'poll' && r.endedBy !== 'service')) return {};
    r.reported = true;
    return {
      payerBefore: r.before?.payer ?? null,
      fingerprintBefore: r.before?.fingerprint ?? null,
      waited: this.waitedOf(r),
      ...(r.state === 'ended' && r.endedBy === 'service' ? { ending: r.ending } : {}),
    };
  }

  private nowMs(): number {
    return Date.parse((this.deps.now ?? (() => new Date().toISOString()))());
  }

  // What the sign-out waited for, once it waited: the calls and the time since the wait began (or until it ended). Null where
  // it never waited for anything.
  private waitedOf(r: LogoutReservation): Waited {
    if (r.waitedFrozen !== null) return r.waitedFrozen;
    if (r.waitStartMs === null) return { calls: [], ms: 0 };
    return { calls: [...r.waitCalls], ms: Math.max(0, this.nowMs() - r.waitStartMs) };
  }

  private async lookAtLoginInForce(): Promise<{ payer: string | null; fingerprint: string | null }> {
    const dir = this.deps.loginDir;
    if (dir === null || this.deps.probe === undefined || kindOf(dir) === 'none') return { payer: null, fingerprint: null };
    try {
      const host = await this.deps.probe(dir);
      if (host.status !== 'ready') return { payer: null, fingerprint: null };
      return { payer: host.billingSource, fingerprint: this.deps.fingerprintOf?.(host) ?? null };
    } catch {
      return { payer: null, fingerprint: null };
    }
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
      this.end(r, 'ended', `The reservation lapsed: no question came for ${this.deps.lapseMs / 1000} seconds.`, 'service', 'lapsed');
    }, this.deps.lapseMs);
  }

  private end(r: LogoutReservation, state: 'done' | 'ended', reason: string | null, by: 'service' | 'cancel' | 'stop', ending: string | null = null): void {
    r.cancel();
    r.cancel = () => {};
    r.cancelBound();
    r.cancelBound = () => {};
    if (r.waiting) {
      r.waitedFrozen = this.waitedOf(r);
      r.waiting = false;
      this.deps.turns.release();
    }
    r.state = state;
    r.reason = reason;
    r.endedBy = by;
    r.ending = ending;
    // The service's stop leaves no ending entry of its own: the stop is its record.
    if (by === 'stop') r.reported = true;
  }
}
