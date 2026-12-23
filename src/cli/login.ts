// `vigivela login`: sign in to a coding agent again, for Vigivela's own login. The owner's command only starts the program's
// own sign-in and asks the owner; the service makes the exchange (src/service/login.ts). It asks which coding agent, whether
// or not a login is there. Setup signs in through the same steps (`signInAndExchange`). Nothing of a login passes through
// here: the sign-in is the agent's own, and the service checks and moves what it wrote.
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { connect, readControlToken, rpc } from '../client/client.ts';
import type { LoginCancelResult, LoginCheckResult, LoginExchangeState, LoginPrepareResult, LoginReplaceResult } from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import type { LoginAgent, LoginEnding, LoginShowResult, RpcMethod } from '../core/protocol.ts';
import { runCodexDeviceLogin } from '../executor/codex-launch.ts';
import { RENEWAL_CLOSE_SERVICES } from '../executor/claude-code.ts';
import { codexChoice } from './codex-choice.ts';
import { keychainClosedProfile, plain, signInCommand } from './format.ts';
import { ask, yesNo } from './interactive.ts';

const SIGN_IN_PROFILE_WORDS = 'On a Mac it runs under a profile that closes the keychain, so that the login is kept as a file.';

// How often the command asks the service about its reservation (the service lets it lapse after 60 seconds without a question).
export const askEveryMs = (): number => {
  const named = Number(process.env.VIGIVELA_LOGIN_ASK_MS);
  return Number.isFinite(named) && named > 0 ? named : 5000;
};

export const out = (text = ''): void => void process.stdout.write(`${plain(text)}\n`);

export function currentUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

export async function call<T>(method: RpcMethod, params: unknown, timeoutMs?: number): Promise<T> {
  const paths = resolvePaths();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  return rpc<T>(paths.socketPath, method, params, timeoutMs, { via: 'cli', token: readControlToken(paths) });
}

// A reservation is given up once, whoever asks first. The main flow and a Ctrl-C can both end a sign-in at the same moment
// (the terminal sends the signal to the program's own sign-in too, and on a busy machine its end can be seen first): the one
// that asks second waits for the first one's request to be answered, so that nothing is said and the command does not exit
// before the service has the cancel. A request that fails is let go: the reservation then lapses by itself.
export function giveUpOnce<E>(take: () => string | null, send: (id: string, ending: E) => Promise<unknown>): (ending: E) => Promise<void> {
  let giving: Promise<void> = Promise.resolve();
  return (ending) => {
    const id = take();
    if (id === null) return giving;
    giving = send(id, ending).then(
      () => undefined,
      () => undefined,
    );
    return giving;
  };
}

// The program's own sign-in, started in the owner's terminal with `dir` as its configuration directory. On a Mac under the
// profile that closes the keychain, so that the login is kept as a file. While it runs the service is asked about the
// reservation. 'ok' when it ended with 0; 'interrupted' when a Ctrl-C ended it (the terminal sends it the signal too).
type SignInEnd = 'ok' | 'failed' | 'interrupted';
async function runSignIn(program: string, dir: string, agent: LoginAgent, grant?: LoginPrepareResult['codex']): Promise<SignInEnd> {
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  chmodSync(dirname(dir), 0o700);
  const codex = agent === 'codex-cli';
  if (codex) {
    mkdirSync(dir, { mode: 0o700 });
    chmodSync(dir, 0o700);
    return grant && (await runCodexDeviceLogin(program, dir, grant, process.env)) ? 'ok' : 'failed';
  }
  const env = { ...process.env, CLAUDE_CONFIG_DIR: dir };
  let argv = [program, 'auth', 'login'];
  if (process.platform === 'darwin') {
    const real = (path: string): string => {
      try {
        return realpathSync(path);
      } catch {
        return path;
      }
    };
    argv = ['/usr/bin/sandbox-exec', '-p', keychainClosedProfile([homedir(), real(homedir())], RENEWAL_CLOSE_SERVICES), ...argv];
  }
  return new Promise<SignInEnd>((done) => {
    const child = spawn(argv[0] ?? program, argv.slice(1), { env, stdio: 'inherit' });
    child.once('error', () => done('failed'));
    child.once('close', (code, signal) => done(code === 0 ? 'ok' : signal === 'SIGINT' ? 'interrupted' : 'failed'));
  });
}

// Where the command is when Ctrl-C comes: asking for the reservation, holding it, or with the exchange asked for.
export type InterruptPhase = 'preparing' | 'held' | 'waiting' | 'exchanging';

// What a Ctrl-C prints, which is only what is true in that phase. Once the exchange is asked for, a cancel cannot undo it.
export function interruptWords(phase: InterruptPhase): string {
  if (phase === 'preparing') return 'Broken off. Nothing was changed. A reservation, if one was made, lapses by itself.';
  if (phase === 'held' || phase === 'waiting') return 'Broken off. Nothing was changed.';
  return 'Broken off. The exchange may be made already or be under way: it goes on in the service. "vigivela doctor" shows whether the login works.';
}

export type SignInResult = 'done' | 'cancelled' | 'failed';

// The steps of a sign-in, for `vigivela login` and for setup. `own`: where the login is kept (for the words only).
// Returns 'done' when the new login is in place, 'cancelled' when the owner said no or broke it off, 'failed' otherwise;
// nothing is changed in the last two.
export async function signInAndExchange(own: string, agent: LoginAgent = 'claude-code'): Promise<SignInResult> {
  const requester = currentUser();
  const label = agent === 'codex-cli' ? 'Codex CLI' : 'Claude Code';
  let reservation: string | null = null;
  let broken = false;
  let signingIn = false;
  // The flow took the sign-in's end by a Ctrl-C as the break-off before the signal reached the command (a busy machine sees
  // the end first): the signal, when it comes, is that same Ctrl-C, and is not acted on again.
  let brokenSeen = false;
  let phase: InterruptPhase = 'preparing';
  // Gives the reservation up, and says why (the journal keeps it with the facts the service holds of the sign-in).
  const cancel = giveUpOnce<LoginEnding>(
    () => {
      const id = reservation;
      reservation = null;
      return id;
    },
    (id, ending) => call<LoginCancelResult>('login.cancel', { reservation: id, agent, ending }),
  );
  // Ctrl-C: the reservation is given up. The program's own sign-in gets the same signal from the terminal.
  const onInterrupt = (): void => {
    broken = true;
    // While the program's own sign-in runs it gets the signal too, ends, and the flow goes on from there. At any other
    // moment (a question is open, or a request is being made) nothing else would end the command: give the reservation up
    // and end it at once.
    if (signingIn || brokenSeen) return;
    // Once the exchange is asked for it is made or waits in the service: breaking off asks the service to give it up, and
    // says what is true by its answer (it may have been made in the meantime).
    void (async () => {
      let said = phase;
      if (phase === 'waiting' && reservation !== null) {
        const id = reservation;
        reservation = null;
        const result = await call<LoginCancelResult>('login.cancel', { reservation: id, agent, ending: 'broken_off' }).catch(() => undefined);
        said = result?.cancelled === true ? 'waiting' : 'exchanging';
      } else if (phase !== 'exchanging') await cancel('broken_off');
      out();
      out(`  ${interruptWords(said)}`);
      process.exit(EXIT.failure);
    })();
  };
  process.on('SIGINT', onInterrupt);
  let beat: ReturnType<typeof setInterval> | undefined;
  try {
    let prepared: LoginPrepareResult;
    try {
      prepared = await call<LoginPrepareResult>('login.prepare', { requester, agent });
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  problem  ${error.message}`);
      return 'failed';
    }
    reservation = prepared.reservation;
    phase = 'held';
    if (prepared.program === null) {
      out(`  ${label} is not installed for the service, so it cannot be signed in.`);
      await cancel('no_program');
      return 'failed';
    }
    // From here the service is asked about the reservation every few seconds, also while the owner signs in and answers.
    beat = setInterval(() => {
      if (reservation !== null) void call<LoginExchangeState>('login.exchange', { reservation, agent }).catch(() => undefined);
    }, askEveryMs());
    out(`  ${label}'s own sign-in starts now, in this terminal, for Vigivela. It keeps the login at ${own}`);
    if (process.platform === 'darwin') out(`  ${SIGN_IN_PROFILE_WORDS}`);
    signingIn = true;
    const ended = await runSignIn(prepared.program, prepared.dir, agent, prepared.codex).finally(() => {
      signingIn = false;
    });
    if (broken || ended === 'interrupted') {
      if (!broken) brokenSeen = true;
      await cancel('broken_off');
      out('  Broken off. Nothing was changed.');
      return 'cancelled';
    }
    if (ended !== 'ok') {
      out('  problem  The sign-in did not finish, so nothing was changed.');
      await cancel('sign_in_failed');
      return 'failed';
    }
    let checked: LoginCheckResult;
    try {
      checked = await call<LoginCheckResult>('login.check', { reservation, agent });
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  problem  The sign-in did not finish, so nothing was changed. ${error.message}`);
      await cancel('check_failed');
      return 'failed';
    }
    if (checked.differing.length > 0) {
      out(`  The new login is paid for by ${checked.payer}. These agreed to another payer:`);
      for (const d of checked.differing) out(`    ${d.kind === 'machine' ? "this machine's default executor" : d.root}: ${d.agreed}`);
      out(`  Their orders will wait for billing until each is chosen again with "vigivela config executor ${agent} --billing <payer>".`);
      const yes = await yesNo('  Exchange the login anyway? [y/N] ', false);
      if (yes !== true || broken) {
        await cancel(broken ? 'broken_off' : 'declined');
        out('  Nothing was changed: the former login is in force.');
        return 'cancelled';
      }
    }
    // The exchange is made at once, or when no Claude Code program runs: the service holds new starts meanwhile.
    phase = 'exchanging';
    try {
      await call<LoginReplaceResult>('login.replace', { reservation, payer: checked.payer, requester, agent });
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  problem  ${error.message}`);
      await cancel('replace_failed');
      return 'failed';
    }
    let finished: Extract<LoginExchangeState, { state: 'done' }> | null = null;
    let told = '';
    for (;;) {
      const state = await call<LoginExchangeState>('login.exchange', { reservation, agent });
      if (state.state === 'done') {
        finished = state;
        break;
      }
      if (state.state === 'ended') {
        out(`  problem  ${state.reason}`);
        reservation = null;
        return 'failed';
      }
      if (state.state === 'waits') {
        phase = 'waiting';
        const running = state.running.join(', ');
        if (running !== told) {
          told = running;
          out(`  Waiting for ${running} to end before the login is exchanged. New starts of ${label} wait too. The sign-in is kept. Ctrl-C breaks it off.`);
        }
      }
      await delay(100);
    }
    reservation = null;
    out(`  ok    signed in for Vigivela; the login is kept at ${own}`);
    if (finished !== null) for (const line of wentOnWords(finished)) out(`  ${line}`);
    return 'done';
  } finally {
    if (beat !== undefined) clearInterval(beat);
    process.off('SIGINT', onInterrupt);
  }
}

// What became of the orders that waited for the login: those that went on, and those that could not, with the reason.
export function wentOnWords(done: { orders: { orderId: string; root: string }[]; failed: { orderId: string; root: string; reason: string }[] }): string[] {
  const lines: string[] = [];
  if (done.orders.length === 0 && done.failed.length === 0) return ['No order waited for the login.'];
  if (done.orders.length > 0) {
    lines.push(`${done.orders.length} order(s) that waited for the login went on:`);
    for (const o of done.orders) lines.push(`  ${o.orderId}  ${o.root}`);
  }
  if (done.failed.length > 0) {
    lines.push(`${done.failed.length} order(s) could not go on:`);
    for (const o of done.failed) lines.push(`  ${o.orderId}  ${o.root}  ${o.reason}`);
  }
  return lines;
}

// The command's own words for the sign-in it would start, outside a terminal.
async function wouldDo(): Promise<string> {
  let command = '';
  try {
    const login = await call<LoginShowResult>('login.show', {});
    if (login.ok && login.dir !== null && login.program !== null) {
      const enclosing = dirname(login.dir);
      command = ` It would start: ${signInCommand(join(dirname(enclosing), `${basename(enclosing)}-new`, 'login'), login.program)} (into a new place, not over the login in force). ${SIGN_IN_PROFILE_WORDS}`;
    }
  } catch {
    // Nothing more to name.
  }
  return `Outside a terminal, vigivela login starts nothing and changes nothing. In a terminal it asks which coding agent to sign in to, starts that agent's own sign-in,${command ? '' : ' '}checks the login and who pays, and puts it in the place of the former login.${command}`;
}

// Asks which coding agent: Claude Code or Codex CLI. Null where the input ended.
export async function chooseAgent(heading: string): Promise<LoginAgent | null> {
  out(heading);
  out('  1  Claude Code');
  const codex = await call<LoginShowResult>('login.show', { agent: 'codex-cli' }).catch(() => null);
  const offer = codexChoice(codex);
  out(`  2  ${offer.lines[0]}`);
  for (const line of offer.lines.slice(1)) out(`                   ${line}`);
  let pick = await ask('Choose (no default): ');
  for (;;) {
    if (pick === null) return null;
    pick = pick.trim();
    if (pick === '1') return 'claude-code';
    if (pick === '2' && offer.usable) return 'codex-cli';
    out(pick === '2' ? offer.refusal ?? '' : '');
    pick = await ask('Type 1 or 2: ');
  }
}

export async function cmdLogin(args: string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({ args, allowPositionals: false, strict: true, options: { json: { type: 'boolean' } } }));
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  if (values.json === true || !terminal) throw new VigivelaError('usage', await wouldDo());
  const agent = await chooseAgent('Signs in again for Vigivela. Which coding agent do you sign in to?');
  if (agent === null) return EXIT.failure;
  const login = await call<LoginShowResult>('login.show', { agent });
  if (!login.ok || login.dir === null) {
    out(login.reason ?? "Vigivela's login for Claude Code cannot be kept here.");
    return EXIT.failure;
  }
  const result = await signInAndExchange(login.dir, agent);
  return result === 'done' ? EXIT.ok : EXIT.failure;
}
