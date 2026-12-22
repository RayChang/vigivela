// `vigivela logout`: clear Vigivela's own login for a coding agent. The owner's command only asks and tells; the service makes
// the sign-out (src/service/login.ts, `LogoutRunner`) with the program's own `auth logout` against Vigivela's login directory,
// in the quiet moment in which no Claude Code program runs. The owner's own login is not touched, and nothing of the program's
// output is repeated here.
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type { LogoutCancelResult, LogoutPrepareResult, LogoutRunResult, LogoutState } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import type { LoginAgent, LoginShowResult } from '../core/protocol.ts';
import { askEveryMs, call, chooseAgent, currentUser, giveUpOnce, out } from './login.ts';
import { yesNo } from './interactive.ts';

export const LOGOUT_ASK = "  Clear Vigivela's login for Claude Code? The owner's own login is not touched. [y/N] ";
export const LOGGED_OUT_WORDS = "Vigivela's login for Claude Code is cleared. The owner's own login is untouched.";
const SIGN_OUT_PROFILE_WORDS = 'On a Mac it runs under a profile that closes the keychain, as the sign-in does.';

// Where the command is when Ctrl-C comes: asking for the reservation, holding it, with the sign-out asked for and waiting, or under way.
export type LogoutPhase = 'preparing' | 'held' | 'waiting' | 'signing';

// What a Ctrl-C prints, which is only what is true in that phase. Once the program's sign-out has begun, a cancel cannot undo it.
export function logoutInterruptWords(phase: LogoutPhase): string {
  if (phase === 'preparing') return 'Broken off. Nothing was changed. A reservation, if one was made, lapses by itself.';
  if (phase === 'held' || phase === 'waiting') return 'Broken off. Nothing was changed.';
  return 'Broken off. The sign-out may be made already or be under way: it goes on in the service. "vigivela doctor" shows whether the login works.';
}

// The open orders that will wait for a login, with their projects.
export function ordersWaitWords(orders: { orderId: string; root: string }[], agent: LoginAgent = 'claude-code'): string[] {
  if (orders.length === 0) return [`No open order is worked by ${agent === 'claude-code' ? 'Claude Code' : 'Codex CLI'} on a subscription.`];
  return [`${orders.length} open order(s) will wait for a login until "vigivela login" is run:`, ...orders.map((o) => `  ${o.orderId}  ${o.root}`)];
}

export type SignOutResult = 'done' | 'cancelled' | 'failed';

async function signOutSteps(agent: LoginAgent): Promise<SignOutResult> {
  const requester = currentUser();
  const label = agent === 'claude-code' ? 'Claude Code' : 'Codex CLI';
  let reservation: string | null = null;
  let phase: LogoutPhase = 'preparing';
  // Given up once: a Ctrl-C that comes while the flow gives it up waits for that request (giveUpOnce).
  const cancel = giveUpOnce<void>(
    () => {
      const id = reservation;
      reservation = null;
      return id;
    },
    (id) => call<LogoutCancelResult>('logout.cancel', { reservation: id, agent }),
  );
  const onInterrupt = (): void => {
    void (async () => {
      let said = phase;
      if (phase === 'waiting' && reservation !== null) {
        const id = reservation;
        reservation = null;
        const result = await call<LogoutCancelResult>('logout.cancel', { reservation: id, agent }).catch(() => undefined);
        said = result?.cancelled === true ? 'waiting' : 'signing';
      } else if (phase !== 'signing') await cancel();
      out();
      out(`  ${logoutInterruptWords(said)}`);
      process.exit(EXIT.failure);
    })();
  };
  process.on('SIGINT', onInterrupt);
  let beat: ReturnType<typeof setInterval> | undefined;
  try {
    let prepared: LogoutPrepareResult;
    try {
      prepared = await call<LogoutPrepareResult>('logout.prepare', { requester, agent });
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  problem  ${error.message}`);
      return 'failed';
    }
    reservation = prepared.reservation;
    phase = 'held';
    if (prepared.program === null) {
      out(`  ${label} is not installed for the service, so it cannot be signed out.`);
      await cancel();
      return 'failed';
    }
    beat = setInterval(() => {
      if (reservation !== null) void call<LogoutState>('logout.state', { reservation, agent }).catch(() => undefined);
    }, askEveryMs());
    for (const line of ordersWaitWords(prepared.orders, agent)) out(`  ${line}`);
    const yes = await yesNo(agent === 'claude-code' ? LOGOUT_ASK : 'Clear Vigivela’s Codex CLI login? [y/N] ', false);
    if (yes !== true) {
      await cancel();
      out('  Nothing was changed: the login is in force.');
      return 'cancelled';
    }
    phase = 'waiting';
    try {
      await call<LogoutRunResult>('logout.run', { reservation, agent });
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  problem  ${error.message}`);
      await cancel();
      return 'failed';
    }
    let told = '';
    for (;;) {
      const state = await call<LogoutState>('logout.state', { reservation, agent });
      if (state.state === 'done') break;
      if (state.state === 'ended') {
        out(`  problem  ${state.reason}`);
        reservation = null;
        return 'failed';
      }
      if (state.state === 'waits') {
        phase = state.running.length > 0 ? 'waiting' : 'signing';
        const running = state.running.join(', ');
        if (running !== '' && running !== told) {
          told = running;
          out(`  Waiting for ${running} to end before the login is cleared. New starts of ${label} wait too. Ctrl-C breaks it off.`);
        }
      }
      await delay(100);
    }
    reservation = null;
    out(`  ok    ${agent === 'claude-code' ? LOGGED_OUT_WORDS : 'Vigivela’s Codex CLI login is cleared.'}`);
    return 'done';
  } finally {
    if (beat !== undefined) clearInterval(beat);
    process.off('SIGINT', onInterrupt);
  }
}

// The command's own words for the sign-out it would make, outside a terminal.
async function wouldDo(): Promise<string> {
  let command = '';
  try {
    const login = await call<LoginShowResult>('login.show', {});
    if (login.ok && login.dir !== null && login.program !== null) command = ` It would run: CLAUDE_CONFIG_DIR=${login.dir} ${login.program} auth logout (${basename(login.program)}'s own sign-out, against Vigivela's login only). ${SIGN_OUT_PROFILE_WORDS}`;
  } catch {
    // Nothing more to name.
  }
  return `Outside a terminal, vigivela logout starts nothing and changes nothing. In a terminal it asks which coding agent to sign out of, names the open orders that will then wait for a login, asks first, and clears Vigivela's login for that agent through the program's own sign-out.${command} The owner's own login is not touched.`;
}

export async function cmdLogout(args: string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({ args, allowPositionals: false, strict: true, options: { json: { type: 'boolean' } } }));
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  if (values.json === true || !terminal) throw new VigivelaError('usage', await wouldDo());
  const agent = await chooseAgent("Clears Vigivela's login. Which coding agent do you sign out of?");
  if (agent === null) return EXIT.failure;
  const login = await call<LoginShowResult>('login.show', { agent });
  if (!login.ok || login.dir === null) {
    out(login.reason ?? "Vigivela's login for Claude Code cannot be kept here.");
    return EXIT.failure;
  }
  return (await signOutSteps(agent)) === 'done' ? EXIT.ok : EXIT.failure;
}
