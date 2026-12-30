// `vigivela setup`: set up the machine once (the sandbox, which AI works new projects and who pays, a try-out) and
// change it later. Everything is a request to the service; two things are done here: writing a key the owner types
// into the machine's key file, because a key goes through no socket, and starting Claude Code's own sign-in in the
// owner's terminal. Setup reads nothing of that sign-in: it looks again through the service. Each confirmed step is saved by itself, so a setup that was broken off goes on.
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { userInfo } from 'node:os';
import { parseArgs } from 'node:util';
import { connect, readControlToken, rpc } from '../client/client.ts';
import {
  SCHEMA_VERSION,
  type ChecksView,
  type ConfigView,
  type DoctorFinding,
  type ExecutorChoice,
  type PolicyView,
  type DoctorView,
  type MachineDefaultExecutor,
  type MachineSettingsView,
  type ProjectWithOtherChoice,
  type SetupOutcome,
  type TryoutResult,
  type WallLookResult,
  type WallStatus,
} from '../core/contracts.ts';
import { EXIT, VigivelaError } from '../core/errors.ts';
import { resolvePaths } from '../core/paths.ts';
import { USAGE_CREDITS_NOTE, USAGE_CREDITS_REMEDY, type LoginShowResult, type RpcMethod } from '../core/protocol.ts';
import { executorName } from '../core/words.ts';
import { KeyFileProblem } from '../project/secrets.ts';
import { CredentialError, parseCredentialReference } from '../executor/credentials.ts';
import { billedBeyondPlan, strongerBeyondPlan } from '../executor/looks.ts';
import { machineKeyFileOf, writeMachineKey } from '../project/machine-keys.ts';
import { SKILL_FILE } from '../project/skill.ts';
import { ask, yesNo } from './interactive.ts';
import { plain, signInCommand } from './format.ts';
import { findAtInit } from './checks-find.ts';
import { codexChoice } from './codex-choice.ts';
import { signInAndExchange } from './login.ts';
import { promptSecret } from './secret-prompt.ts';
import { offerTools } from './tools.ts';

const CLAUDE_CODE = 'claude-code';
const CODEX_CLI = 'codex-cli';
const MODEL_API = 'model-api';
const DEFAULT_KEY_NAME = 'ANTHROPIC_API_KEY';
// A try-out may take as long as the service allows it, and the answer comes when it has ended.
const TRYOUT_WAIT_MS = 150_000;
// The trial of a program that tells the owner: its own limit, and the stop of what it left running.
const NOTIFY_WAIT_MS = 40_000;
const WONT_RUN = ['a coding agent', 'a check', 'a comparison'];

// The answer to a trial did not come: the service may still finish it and set the program, which the bare words of a
// request that ran out of time do not say.
export function trialUnsettled(error: unknown): unknown {
  if (!(error instanceof VigivelaError) || error.code !== 'service_unavailable') return error;
  return new VigivelaError(error.code, `${error.message} Whether the program is set now is not known: the service may still finish its trial and set it. The same command again settles it.`);
}

// What the owner chose or what a script passed: the shape the service takes for an executor.
interface Candidate {
  executor: string;
  billing: string | null;
  model: string | null;
  credential: string | null;
  maxTokens: number | null;
  maxAttempts: number | null;
  callTimeoutSeconds: number | null;
}

// The input ended or was interrupted: nothing more is asked, and what was saved stays.
class Stopped extends Error {}

function currentUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

async function call<T>(method: RpcMethod, params: unknown, timeoutMs?: number): Promise<T> {
  const paths = resolvePaths();
  await connect({ paths, autostart: process.env.VIGIVELA_NO_AUTOSTART !== '1' });
  return rpc<T>(paths.socketPath, method, params, timeoutMs, { via: 'cli', token: readControlToken(paths) });
}

const out = (text = ''): void => void process.stdout.write(`${plain(text)}\n`);

// Who pays, in words.
export function payer(billing: string): string {
  if (billing.startsWith('subscription:')) return `your subscription (${billing.slice('subscription:'.length)})`;
  return `use of a key (${billing})`;
}

export function limitsLine(d: Pick<MachineDefaultExecutor, 'budget' | 'attemptsNamed' | 'callTimeoutSeconds'>): string {
  const minutes = d.callTimeoutSeconds % 60 === 0 ? `${d.callTimeoutSeconds / 60} minutes` : `${d.callTimeoutSeconds} seconds`;
  const tokens = d.budget.maxTokens === null ? 'no token limit' : `${d.budget.maxTokens} tokens`;
  // How many an order gets without a number of the owner's is the project's rules to say.
  const attempts = d.attemptsNamed === false ? "as many attempts as the project's rules give it" : `up to ${d.budget.maxAttempts} attempts`;
  return `${attempts}, ${minutes} a call, ${tokens}`;
}

const candidateOf = (d: MachineDefaultExecutor): Candidate => ({
  executor: d.executor,
  billing: d.billingSource,
  model: d.model,
  credential: d.credential,
  maxTokens: d.budget.maxTokens,
  maxAttempts: d.attemptsNamed === false ? null : d.budget.maxAttempts,
  callTimeoutSeconds: d.callTimeoutSeconds,
});

const wallWords = (w: WallStatus): string => {
  const { mode, detail } = w.containment;
  if (mode === 'bwrap') return 'in force (bubblewrap)';
  if (mode === 'srt') return 'in force (sandbox runtime)';
  if (mode === 'off') return 'turned off by its owner';
  return `not in force (${detail ?? 'no wall can be set up'})`;
};

const wallUp = (w: WallStatus): boolean => w.containment.mode !== 'unavailable';

export function outcomeOf(view: MachineSettingsView, tryout: TryoutResult | null, failedTry = false): SetupOutcome {
  const def = view.defaultExecutor;
  const up = wallUp(view.wall);
  let result: SetupOutcome['result'] = 'not_ready';
  if (up && def !== null && !failedTry) result = def.tried !== null ? 'ready' : 'set_not_tried';
  return {
    schemaVersion: SCHEMA_VERSION,
    result,
    wall: view.wall,
    defaultExecutor: def,
    wallDirectories: view.wallDirectories,
    // A service of an earlier version knows of no such program.
    notify: view.notify ?? null,
    tryout,
    wontRun: up ? [] : WONT_RUN,
    projectsWithOtherChoice: view.projectsWithOtherChoice,
  };
}

function otherChoiceLines(list: ProjectWithOtherChoice[]): string[] {
  if (list.length === 0) return [];
  const lines = ['', 'These projects keep their own choice, which is not the machine\'s default:'];
  for (const p of list) lines.push(`  ${p.root}: ${executorName(p.executor)}, paid for by ${payer(p.billingSource)}`);
  lines.push('A project changes to the default when you run "vigivela init" in it again and say yes.');
  return lines;
}

// The last screen: what the machine is now, and the next command.
export function renderEnd(o: SetupOutcome): string {
  const lines: string[] = [];
  if (o.result === 'ready') lines.push('This machine is ready.');
  else if (o.result === 'set_not_tried') lines.push('This machine is set, but the AI was not tried: nothing proves yet that it answers.');
  else lines.push('This machine is not ready.');
  lines.push(`  sandbox     ${wallWords(o.wall)}`);
  const def = o.defaultExecutor;
  lines.push(`  AI          ${def === null ? 'none chosen: new projects get no executor' : `${executorName(def.executor)}${def.credential === null ? '' : `, key at ${def.credential}`}`}`);
  if (def !== null) {
    lines.push(`  paid by     ${payer(def.billingSource)}`);
    lines.push(`  each order  ${limitsLine(def)} (vigivela config changes them)`);
  }
  lines.push(`  notices     ${o.notify === null ? 'none: "vigivela wait" tells you when an order waits for you (--notify <name> names a program that does)' : `${o.notify.program} tells you when an order waits for you`}`);
  if (o.wontRun.length > 0) lines.push(`  Without a wall, ${o.wontRun.slice(0, -1).join(', ')} and ${o.wontRun.at(-1)} will not run.`);
  lines.push(...otherChoiceLines(o.projectsWithOtherChoice));
  lines.push('Next, in a project: vigivela init');
  return lines.join('\n');
}

// --- Scripts ----------------------------------------------------------------------------------------

// Said before a model of that kind is saved (billedBeyondPlan).
export const BEYOND_PLAN = 'Note: Fable can be billed beyond the plan. A subscription pays for Claude Code here, Claude Code takes usage credits without asking, and Vigivela cannot tell when it does.';

const FLAGS = 'Flags: --executor <claude-code|model-api|codex-cli|none> --billing <source> [--credential <store>:<name>] [--model <model>] [--max-attempts <n>] [--max-tokens <n>] [--call-timeout <seconds>] (--try | --no-try) [--wall-dir <path>]... [--notify <name>|none] [--json]. A key is never taken in a flag: name where it is kept (machine:<NAME>, env:<NAME>, command:<name>, secret-service:<name>, keychain:<name>).';

function wholeNumber(value: string | undefined, flag: string): number | null {
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,14}$/.test(value)) throw new VigivelaError('usage', `${flag} takes a whole number above zero.`);
  return Number(value);
}

const SIGN_IN_PROFILE_WORDS = 'On a Mac it runs under a profile that closes the keychain, so that the login is kept as a file.';

// Outside a terminal setup starts no sign-in. Where Vigivela's login is missing it names the one it would start.
async function signInHint(): Promise<string> {
  try {
    const login = await call<LoginShowResult>('login.show', {});
    if (!login.ok || login.present || login.program === null || login.dir === null) return '';
    return `It starts no sign-in without a terminal. Vigivela has no login of its own for Claude Code yet; "vigivela setup" in a terminal would start: ${signInCommand(login.dir, login.program)}. ${SIGN_IN_PROFILE_WORDS} `;
  } catch {
    return '';
  }
}

async function scripted(values: ReturnType<typeof setupValues>['values']): Promise<number> {
  const json = values.json ?? false;
  const dirs = values['wall-dir'] ?? [];
  const executor = values.executor;
  const notify = values.notify;
  if (executor === undefined && dirs.length === 0 && notify === undefined) {
    throw new VigivelaError('usage', `Outside a terminal, vigivela setup needs flags, and without them it changes nothing. ${await signInHint()}${FLAGS}`);
  }
  if (values.try && values['no-try']) throw new VigivelaError('usage', 'Use either --try or --no-try, not both.');
  const settings = [values.billing, values.model, values.credential, values['max-attempts'], values['max-tokens'], values['call-timeout']];
  let candidate: Candidate | null = null;
  if (executor === undefined) {
    if (settings.some((v) => v !== undefined) || values.try || values['no-try']) throw new VigivelaError('usage', `These flags belong with --executor. ${FLAGS}`);
  } else if (executor === 'none') {
    if (settings.some((v) => v !== undefined) || values.try || values['no-try']) throw new VigivelaError('usage', '"--executor none" takes no other setting.');
  } else {
    if (executor !== CLAUDE_CODE && executor !== MODEL_API && executor !== CODEX_CLI) throw new VigivelaError('usage', `--executor is claude-code, model-api, codex-cli or none, not "${executor}".`);
    if (values.billing === undefined) throw new VigivelaError('usage', `Pass --billing <source>: who pays, as you agree to (vigivela config shows it). ${FLAGS}`);
    if (!values.try && !values['no-try']) throw new VigivelaError('usage', `Say whether to try it out: --try (one short message, which uses a little of your plan or key) or --no-try. ${FLAGS}`);
    candidate = {
      executor,
      billing: values.billing,
      model: values.model ?? null,
      credential: values.credential ?? null,
      maxTokens: wholeNumber(values['max-tokens'], '--max-tokens'),
      maxAttempts: wholeNumber(values['max-attempts'], '--max-attempts'),
      callTimeoutSeconds: wholeNumber(values['call-timeout'], '--call-timeout'),
    };
    if (billedBeyondPlan(executor, values.billing, [values.model])) process.stderr.write(`${BEYOND_PLAN}\n`);
  }
  for (const dir of dirs) if (dir === '' || dir.includes(delimiter)) throw new VigivelaError('usage', `--wall-dir names one directory, not a list: "${dir}".`);
  const requester = currentUser();

  let view = await call<MachineSettingsView>('machine.show', {});
  if (notify !== undefined) {
    // It runs the program once; where that fails, nothing that was passed is changed.
    const hadNone = (view.notify ?? null) === null;
    view = await call<MachineSettingsView>('machine.change', { notify, requester }, NOTIFY_WAIT_MS).catch((error: unknown) => {
      throw notify === 'none' ? error : trialUnsettled(error);
    });
    const now = view.notify ?? null;
    if (!json) {
      if (now === null) out('No program is named: "vigivela wait" tells you when an order waits for you.\n');
      else out(`The trial of ${now.program} went through; it is run once for each wait from now on.${hadNone && now.ordersWaiting > 0 ? ` ${now.ordersWaiting === 1 ? '1 order waits for you already and is not told' : `${now.ordersWaiting} orders wait for you already and are not told`} (vigivela list, in their projects).` : ''}\n`);
    }
  }
  if (dirs.length > 0) {
    const have = view.wallDirectories?.directories ?? [];
    const wanted = [...new Set([...have, ...dirs.map((d) => resolve(process.cwd(), d))])];
    if (wanted.length !== have.length) {
      view = await call<MachineSettingsView>('machine.change', { wallRead: wanted, requester });
      if (view.wall.changedSince) view = { ...view, wall: (await call<WallLookResult>('wall.look', {})).wall };
    }
  }
  let tryout: TryoutResult | null = null;
  let failed = false;
  if (executor === 'none') view = await call<MachineSettingsView>('machine.change', { defaultExecutor: { executor: 'none', billing: null, model: null, credential: null, maxTokens: null, maxAttempts: null, callTimeoutSeconds: null }, requester });
  else if (candidate !== null) {
    if (values.try) {
      tryout = await call<TryoutResult>('tryout.run', { defaultExecutor: candidate, saveAsDefault: true, requester }, TRYOUT_WAIT_MS);
      failed = tryout.outcome !== 'answered';
      view = await call<MachineSettingsView>('machine.show', {});
    } else view = await call<MachineSettingsView>('machine.change', { defaultExecutor: candidate, requester });
  }
  const outcome = outcomeOf(view, tryout, failed);
  if (json) out(JSON.stringify(outcome, null, 2));
  else {
    if (tryout?.failure) out(`The try-out failed (${tryout.failure.kind}): ${tryout.failure.reason}\nThe machine's default is as it was.\n`);
    out(renderEnd(outcome));
  }
  // Naming the program is done when it is saved, also on a machine that is not ready otherwise.
  if (executor === undefined && dirs.length === 0) return EXIT.ok;
  return outcome.result === 'not_ready' ? EXIT.failure : EXIT.ok;
}

// --- In a terminal ----------------------------------------------------------------------------------

// The directory a tool lies in, as this shell finds it: where the wall may be told to show it. A package manager's
// own prefix (".../Cellar/<tool>/...") is the prefix; otherwise the tool's directory's parent.
function directoryOf(tool: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, tool);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      const real = realpathSync(candidate);
      const cellar = real.indexOf('/Cellar/');
      return cellar > 0 ? real.slice(0, cellar) : dirname(dirname(real));
    } catch {
      continue;
    }
  }
  return null;
}

// The names (never the values) of the lines of the machine's key file, for the owner to see what is already kept.
function machineKeyNames(): string[] {
  let text: string;
  try {
    text = readFileSync(machineKeyFileOf(resolvePaths().stateDir), 'utf8');
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const name = /^(?:export\s+)?([^=\s]+)\s*=/.exec(line)?.[1];
    if (name !== undefined) names.push(name);
  }
  return names;
}

async function answer(question: string): Promise<string> {
  const line = await ask(question);
  if (line === null) throw new Stopped();
  return line.trim();
}

async function agree(question: string, defaultYes: boolean): Promise<boolean> {
  const yes = await yesNo(question, defaultYes);
  if (yes === null) throw new Stopped();
  return yes;
}

const requesterNow = currentUser();

async function stepSandbox(view: MachineSettingsView): Promise<MachineSettingsView> {
  out('1 of 3  Sandbox');
  let now = view;
  for (;;) {
    const w = now.wall;
    if (w.containment.mode === 'bwrap' || w.containment.mode === 'srt') {
      out(`  ok    ${wallWords(w)}`);
      if (w.directories.length > 0) out(`        also shown to it: ${w.directories.join(', ')}`);
      return offerTools({ call, out: (text) => out(`  ${text}`), yes: (question) => agree(`  ${question}`, true), requester: requesterNow }, now);
    }
    if (w.containment.mode === 'off') {
      out('  attention  The wall is turned off by its owner (the service was started so): every gate of every order is a person\'s.');
      return now;
    }
    out(`  problem  No wall can be set up (${w.containment.detail ?? 'the reason is not known'}).`);
    if (w.remedy !== null) out(`           ${w.remedy}`);
    let tool: string | null = null;
    const outside = /^(\S+) is installed outside what the wall shows/.exec(w.containment.detail ?? '');
    if (outside) tool = outside[1] ?? null;
    if (tool !== null) {
      // The tool lies where the wall shows nothing: the owner may let it show that one directory.
      let dir = directoryOf(tool);
      if (dir !== null) {
        if (!(await agree(`  ${tool} lies under ${dir}. Let the wall show that directory? [Y/n] `, true))) dir = null;
      } else {
        const typed = await answer('  Type the directory ' + tool + ' lies under, to let the wall show it (Enter to skip): ');
        dir = typed === '' ? null : resolve(typed);
      }
      if (dir !== null) {
        const have = now.wallDirectories?.directories ?? [];
        try {
          now = await call<MachineSettingsView>('machine.change', { wallRead: [...new Set([...have, dir])], requester: requesterNow });
          out(`  saved   the wall shows ${dir}`);
          now = { ...now, wall: (await call<WallLookResult>('wall.look', {})).wall };
          continue;
        } catch (error) {
          if (!(error instanceof VigivelaError)) throw error;
          out(`  ${error.message}`);
        }
      }
    }
    const reply = await answer('  Put it right as the line above says, then press Enter to look again (type s to go on without a wall): ');
    if (reply.toLowerCase() === 's') {
      out(`  Without a wall, ${WONT_RUN.slice(0, -1).join(', ')} and ${WONT_RUN.at(-1)} will not run, and this machine will not be ready.`);
      return now;
    }
    try {
      now = { ...(await call<MachineSettingsView>('machine.show', {})), wall: (await call<WallLookResult>('wall.look', {})).wall };
    } catch (error) {
      if (!(error instanceof VigivelaError)) throw error;
      out(`  ${error.message}`);
    }
  }
}

type Probe = { ok: true; payer: string } | { ok: false; status: string | null; message: string };

// Ask the service whether an executor can be chosen now, and who would pay: a choice without a payer is refused with it named.
async function probe(candidate: Candidate): Promise<Probe> {
  try {
    await call('machine.change', { defaultExecutor: { ...candidate, billing: null }, requester: requesterNow });
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    const named = error.code === 'invalid_request' ? error.details?.billingSource : undefined;
    if (typeof named === 'string') return { ok: true, payer: named };
    if (error.code === 'executor_unavailable') return { ok: false, status: typeof error.details?.status === 'string' ? error.details.status : null, message: error.message };
    throw error;
  }
  return { ok: false, status: null, message: 'The service did not say who pays.' };
}

const findingOf = (doctor: DoctorView, executor: string): DoctorFinding | undefined => doctor.findings.find((f) => f.check === 'executor' && f.subject === executor);

const blank = (executor: string): Candidate => ({ executor, billing: null, model: null, credential: null, maxTokens: null, maxAttempts: null, callTimeoutSeconds: null });

// Starts Claude Code's sign-in for Vigivela's own login (used with the wall on or off), through the same steps as
// `vigivela login`: the program signs in into a new place, the service checks it and exchanges it with the former login (with
// none there it is a first sign-in). True when the login is in place; false when it failed or was broken off, and nothing
// was changed. `login`: the place, already checked.
async function signInForVigivela(login: LoginShowResult): Promise<boolean> {
  if (login.dir === null) return false;
  if (login.program === null) {
    out('  Claude Code is not installed for the service, so it cannot be signed in.');
    return false;
  }
  return (await signInAndExchange(login.dir)) === 'done';
}

// Which AI works new projects. Nothing is chosen until the owner answers, also when one is found.
async function stepWhichAi(view: MachineSettingsView): Promise<Candidate & { keep: boolean }> {
  out();
  out('2 of 3  Which AI does the work?');
  const kept = view.defaultExecutor;
  if (kept !== null) {
    out(`  Set now: ${executorName(kept.executor)}, paid for by ${payer(kept.billingSource)}${kept.credential === null ? '' : `, key at ${kept.credential}`}; ${kept.tried === null ? 'not tried' : 'tried: it answered'}.`);
    if (await agree('  Keep it? [Y/n] ', true)) return { ...candidateOf(kept), keep: true };
  }
  for (;;) {
    let doctor = await call<DoctorView>('doctor.show', { cwd: '/' });
    const claude = await probe(blank(CLAUDE_CODE));
    let finding = findingOf(doctor, CLAUDE_CODE);
    let behind = finding?.level === 'ok';
    if (claude.ok) {
      out(`  1  Claude Code   signed in, paid for by ${payer(claude.payer)}; ${behind ? 'works behind the wall here' : 'cannot work behind the wall here'}`);
      out('                   To change the account, run "vigivela login".');
      if (!behind && finding?.remedy) out(`                   ${finding.remedy}`);
    } else {
      out(`  1  Claude Code   ${claude.status === 'login_required' ? 'not signed in' : claude.status === 'not_installed' ? 'not installed' : 'cannot be used'}`);
    }
    const codex = await call<LoginShowResult>('login.show', { agent: CODEX_CLI }).catch(() => null);
    const offer = codexChoice(codex);
    out(`  2  ${offer.lines[0]}`);
    for (const line of offer.lines.slice(1)) out(`                   ${line}`);
    out(`  3  Model API     needs an Anthropic key, the one provider the model API speaks to in this version; paid for by use of that key`);
    out('                   Results may be poorer than with 1 or 2: no coding agent does the work, and Vigivela gives the model only a few tools.');
    const kept = machineKeyNames();
    if (kept.length > 0) out(`                   Kept in this machine's key file: ${kept.map((n) => `machine:${n}`).join(', ')}`);
    const found = process.env[DEFAULT_KEY_NAME];
    if (found !== undefined && found !== '') out(`                   A key is in this shell's environment (${DEFAULT_KEY_NAME}). It is used only if you name it: env:${DEFAULT_KEY_NAME}`);
    let pick = await answer('  Choose (no default): ');
    for (;;) {
      while (pick !== '1' && pick !== '2' && pick !== '3') pick = await answer('  Type 1, 2 or 3: ');
      if (pick !== '2' || offer.usable) break;
      out(`  ${offer.refusal}`);
      pick = await answer('  Type 1, 2 or 3: ');
    }
    if (pick === '1') {
      // Claude Code is paid for by its subscription, through Vigivela's own login, with the wall on or off. Sign in where it is missing, or
      // where the program says it is not logged in (an ended login): the service's look is the measure.
      const login = await call<LoginShowResult>('login.show', {});
      if (!login.ok) {
        out(`  ${login.reason ?? "Vigivela's login for Claude Code cannot be kept here."}`);
        out();
        continue;
      }
      let state = await probe(blank(CLAUDE_CODE));
      let needs = !login.present || (!state.ok && state.status === 'login_required');
      while (needs) {
        if (!(await signInForVigivela(login))) break;
        state = await probe(blank(CLAUDE_CODE));
        if (state.ok || state.status !== 'login_required' || /keychain/i.test(state.message)) break;
        out('  The program still says it is not logged in.');
        needs = await agree('  Start the sign-in again? [Y/n] ', true);
      }
      doctor = await call<DoctorView>('doctor.show', { cwd: '/' });
      finding = findingOf(doctor, CLAUDE_CODE);
      behind = finding?.level === 'ok';
      if (!state.ok) {
        out(`  ${state.message}`);
        out();
        continue;
      }
      if (!behind && wallUp(view.wall)) {
        out('  Claude Code cannot work behind the wall here, so it is not offered.');
        out();
        continue;
      }
      if (state.payer.startsWith('subscription:')) {
        out(`  ${USAGE_CREDITS_NOTE}`);
        out(`  ${USAGE_CREDITS_REMEDY}`);
      }
      return { ...blank(CLAUDE_CODE), billing: state.payer, keep: false };
    }
    if (pick === '2' && codex?.ok && codex.dir !== null) {
      let state = await probe(blank(CODEX_CLI));
      if (!codex.present || (!state.ok && state.status === 'login_required')) {
        if (await signInAndExchange(codex.dir, CODEX_CLI) !== 'done') continue;
        state = await probe(blank(CODEX_CLI));
      }
      if (!state.ok) { out(state.message); continue; }
      return { ...blank(CODEX_CLI), billing: state.payer, keep: false };
    }
    const chosen = await chooseKey();
    if (chosen === null) {
      out();
      continue;
    }
    const state = await probe({ ...blank(MODEL_API), credential: chosen });
    if (!state.ok) {
      out(`  ${state.message}`);
      out();
      continue;
    }
    out(`  The model API, with the key at ${chosen}, is paid for by ${state.payer}.`);
    if (!(await agree('  Agree to that payer? [Y/n] ', true))) {
      out();
      continue;
    }
    return { ...blank(MODEL_API), credential: chosen, billing: state.payer, keep: false };
  }
}

// Where the key is kept: a reference the owner names, or a key typed here (not shown, written to the machine's key file).
async function chooseKey(): Promise<string | null> {
  const reference = await answer(`  Where is the key kept? Type a reference (machine:<NAME>, env:<NAME>, command:<name>, secret-service:<name>, keychain:<name>), or press Enter to type the key itself: `);
  if (reference !== '') {
    // Checked here, so that a key pasted at this question is neither sent to the service nor shown again.
    try {
      parseCredentialReference(reference);
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      out(`  ${error.message}`);
      out('  If that was the key itself, it was not saved or sent anywhere: press Enter at this question to type it unseen.');
      return null;
    }
    return reference;
  }
  const name = (await answer(`  Name to keep it under in this machine's key file (Enter: ${DEFAULT_KEY_NAME}): `)) || DEFAULT_KEY_NAME;
  const typed = await promptSecret('  Key (it is not shown): ');
  if (typed === null) throw new Stopped();
  if (typed === '') {
    out('  No key was typed.');
    return null;
  }
  let done: Awaited<ReturnType<typeof writeMachineKey>>;
  try {
    done = await writeMachineKey(resolvePaths().stateDir, name, typed);
    out(`  saved   the key is in this machine's key file (${machineKeyFileOf(resolvePaths().stateDir)}) as ${name} (${done}); the service keeps only the reference machine:${name}`);
  } catch (error) {
    if (error instanceof KeyFileProblem) {
      out(`  The key was not saved: ${error.message}.`);
      return null;
    }
    throw error;
  }
  // The key went into the file, past the service: the CLI tells it so, with the reference and whether a key was
  // replaced, so that the act is an entry of the journal. The key itself is never sent.
  try {
    await call('machine.key', { reference: `machine:${name}`, replaced: done === 'replaced', requester: requesterNow });
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    out(`  The service was not told of the key: ${error.message}`);
  }
  return `machine:${name}`;
}

async function stepTry(candidate: Candidate & { keep: boolean }, view: MachineSettingsView): Promise<{ view: MachineSettingsView; tryout: TryoutResult | null; again: boolean }> {
  out();
  out('3 of 3  Try it');
  const billing = candidate.billing ?? '';
  if (candidate.keep && view.defaultExecutor?.tried) {
    out('  ok    it answered a try-out already');
    return { view, tryout: null, again: false };
  }
  // The coding agent starts only behind the wall: with none, a try-out cannot run.
  if (!wallUp(view.wall) && (candidate.executor === CLAUDE_CODE || candidate.executor === CODEX_CLI)) {
    out(`  Without a wall in force ${executorName(candidate.executor)} is not started, so it cannot be tried. It is saved as set, not tried.`);
    return { view: await call<MachineSettingsView>('machine.change', { defaultExecutor: candidate, requester: requesterNow }), tryout: null, again: false };
  }
  out(`  One short message to ${executorName(candidate.executor)}${wallUp(view.wall) && view.wall.containment.mode !== 'off' ? ', behind the wall' : ''}. It uses a little of ${billing.startsWith('subscription:') ? 'your subscription' : 'your key'}.`);
  if (!(await agree('  Send it? [Y/n] ', true))) {
    const saved = await call<MachineSettingsView>('machine.change', { defaultExecutor: candidate, requester: requesterNow });
    out('  saved   set, not tried');
    return { view: saved, tryout: null, again: false };
  }
  const result = await call<TryoutResult>('tryout.run', { defaultExecutor: candidate, saveAsDefault: true, requester: requesterNow }, TRYOUT_WAIT_MS);
  const now = await call<MachineSettingsView>('machine.show', {});
  if (result.outcome === 'answered') {
    out(`  ok    answered in ${Math.max(1, Math.round(result.durationMs / 1000))} s; saved as this machine's default`);
    return { view: now, tryout: result, again: false };
  }
  out(`  problem  It did not answer (${result.failure?.kind ?? 'unknown'}): ${result.failure?.reason ?? ''}`);
  out('           The default is as it was. Choose again.');
  return { view: now, tryout: result, again: true };
}

async function interactive(): Promise<number> {
  out('Sets up this machine. No project is changed.');
  out();
  let view = await call<MachineSettingsView>('machine.show', {});
  view = await stepSandbox(view);
  let tryout: TryoutResult | null = null;
  for (;;) {
    const candidate = await stepWhichAi(view);
    const step = await stepTry(candidate, view);
    view = step.view;
    tryout = step.tryout;
    if (!step.again) break;
    // Back to step 2: a failure leaves the former default, and the owner picks again.
    out();
  }
  view = await call<MachineSettingsView>('machine.show', {});
  out();
  const outcome = outcomeOf(view, tryout);
  out(renderEnd(outcome));
  return outcome.result === 'not_ready' ? EXIT.failure : EXIT.ok;
}

// --- The command ------------------------------------------------------------------------------------

function setupValues(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean' },
        executor: { type: 'string' },
        billing: { type: 'string' },
        credential: { type: 'string' },
        model: { type: 'string' },
        'max-attempts': { type: 'string' },
        'max-tokens': { type: 'string' },
        'call-timeout': { type: 'string' },
        try: { type: 'boolean' },
        'no-try': { type: 'boolean' },
        'wall-dir': { type: 'string', multiple: true },
        notify: { type: 'string' },
      },
    });
  } catch (error) {
    throw new VigivelaError('usage', `${(error as Error).message} Run "vigivela help".`);
  }
}

export async function cmdSetup(args: string[]): Promise<number> {
  const parsed = setupValues(args);
  if (parsed.positionals.length > 0) throw new VigivelaError('usage', 'vigivela setup takes no arguments.');
  const values = parsed.values;
  const anyFlag = Object.entries(values).some(([name, value]) => name !== 'json' && value !== undefined);
  const terminal = process.stdin.isTTY === true && process.stdout.isTTY === true;
  if (anyFlag || values.json || !terminal) return scripted(values);
  try {
    return await interactive();
  } catch (error) {
    if (!(error instanceof Stopped)) throw error;
    out();
    out('Stopped. What was saved stays; run "vigivela setup" again to go on.');
    return EXIT.failure;
  }
}

// --- `vigivela init`: the machine's default offered to a project -------------------------------------

// Whether a project's own choice is the machine's default: the same executor, model, payer and key.
export function sameChoice(own: Pick<ExecutorChoice, 'executor' | 'model' | 'billingSource' | 'credential'>, def: MachineDefaultExecutor): boolean {
  return own.executor === def.executor && own.model === def.model && own.billingSource === def.billingSource && own.credential === def.credential;
}

// Before a project is registered: `--use-default-executor` needs a default and the payer it names.
export async function checkUseDefault(billing: string | undefined): Promise<void> {
  if (billing === undefined) throw new VigivelaError('usage', '--use-default-executor needs --billing <source>: the payer of the machine\'s default, which you agree to (vigivela setup shows it).');
  const machine = await call<MachineSettingsView>('machine.show', {});
  const def = machine.defaultExecutor;
  if (def === null) throw new VigivelaError('usage', 'This machine has no default executor. Run "vigivela setup" first.');
  if (def.billingSource !== billing) {
    throw new VigivelaError('usage', `The machine's default is paid for by ${def.billingSource}, not ${billing}. Agree to it with --billing ${def.billingSource}, or choose another executor with "vigivela config executor".`);
  }
}

// The machine has no word on the planning's model, nor on who does clear or large work: the project's own stays where the
// same agent goes on working it.
const keptOf = (def: MachineDefaultExecutor, own: ConfigView['executor']): Pick<ExecutorChoice, 'planningModel' | 'lighterWork' | 'strongerWork'> =>
  own?.executor === def.executor ? own : { planningModel: null, lighterWork: false, strongerWork: false };

// Said before the default is taken where what the project keeps can bill beyond the plan with it.
function warnOfDefault(def: MachineDefaultExecutor, own: ConfigView['executor']): void {
  const { planningModel, strongerWork } = keptOf(def, own);
  if (strongerWork && strongerBeyondPlan(def.executor, def.billingSource, def.model)) process.stderr.write(`${BEYOND_PLAN} ${USAGE_CREDITS_REMEDY}\n`);
  else if (billedBeyondPlan(def.executor, def.billingSource, [planningModel])) process.stderr.write(`${BEYOND_PLAN}\n`);
}

async function recordDefault(root: string, def: MachineDefaultExecutor, own: ConfigView['executor']): Promise<ConfigView> {
  const { planningModel, lighterWork, strongerWork } = keptOf(def, own);
  return call<ConfigView>('config.executor', {
    cwd: root,
    executor: def.executor,
    billing: def.billingSource,
    model: def.model,
    ...(planningModel ? { planningModel } : {}),
    ...(lighterWork ? { lighterWork } : {}),
    ...(strongerWork ? { strongerWork } : {}),
    credential: def.credential,
    maxTokens: def.budget.maxTokens,
    maxAttempts: def.attemptsNamed === false ? null : def.budget.maxAttempts,
    callTimeoutSeconds: def.callTimeoutSeconds,
    requester: currentUser(),
  });
}

const defaultWords = (def: MachineDefaultExecutor): string => `${executorName(def.executor)}, paid for by ${payer(def.billingSource)}${def.credential === null ? '' : ` (key ${def.credential})`}`;

// What `init` says and asks about the project's executor after the sources are saved, and the commands that are left.
// `mode`: "ask" in a terminal, "flag" with --use-default-executor, "quiet" for a script that chose nothing.
export async function afterInit(root: string, mode: 'ask' | 'flag' | 'quiet', json: boolean, asks: boolean): Promise<void> {
  if (json && mode === 'quiet') return;
  const say = (text: string): void => {
    if (!json) out(text);
  };
  const machine = await call<MachineSettingsView>('machine.show', {});
  const def = machine.defaultExecutor;
  let config = await call<ConfigView>('config.show', { cwd: root });
  if (def === null) {
    say('\nThis machine has no default executor, so no executor is chosen for this project. "vigivela setup" sets one up for every project; "vigivela config executor" chooses one for this project only.');
  } else {
    const own = config.executor;
    if (own !== null && sameChoice(own, def)) {
      // Nothing to ask.
    } else if (mode === 'flag') {
      warnOfDefault(def, own);
      config = await recordDefault(root, def, own);
      say(`\nThis project's orders are worked by ${defaultWords(def)}: the machine's default.`);
    } else if (mode === 'ask') {
      out();
      if (own === null) {
        out("Who works this project's orders?");
        out(`  ${defaultWords(def)}: this machine's default`);
        if ((await yesNo('  Use it? [Y/n] ', true)) === true) {
          config = await recordDefault(root, def, own);
          out('  Recorded: this is the project\'s own choice now.');
        } else out('  No executor is chosen for this project: its orders wait. "vigivela config executor" chooses one.');
      } else {
        out(`This project's AI:       ${executorName(own.executor)}, paid for by ${payer(own.billingSource)}${own.credential === null ? '' : ` (key ${own.credential})`}`);
        out(`This machine's default:  ${defaultWords(def)}`);
        warnOfDefault(def, own);
        if ((await yesNo('Change to the default? [y/N] ', false)) === true) {
          config = await recordDefault(root, def, own);
          out('Recorded: the default is now the project\'s own choice.');
        } else out("Kept: the project's own choice.");
      }
    } else if (own === null) {
      say(`\nThe machine's default is ${defaultWords(def)}. To use it here: vigivela init --use-default-executor --billing ${def.billingSource}`);
    }
  }
  if (json) return;
  const [checks, shown] = await Promise.all([call<ChecksView>('checks.show', { cwd: root }), call<PolicyView>('policy.show', { cwd: root })]);
  const policy = asks ? await askByItself(root, config, shown) : shown;
  if (config.delivery.way === 'directory' && policy.accepted?.rules.deliversByItself) {
    out('\nThe rules in force let Vigivela work without you only where an order has a git branch of its own. Results go straight into this directory now, so you are asked before each order starts.');
  }
  // Asked last, since it may take minutes. A project that has checks, or a file of them nobody accepted, is not asked.
  const hasChecks = (checks.accepted?.checks.length ?? 0) > 0 || (asks && checks.upToDate && (await findAtInit(root)));
  const left: string[] = [];
  if (!hasChecks) left.push(`  checks it may run         ${checks.upToDate ? 'vigivela checks find' : 'vigivela checks'}`);
  if (policy.accepted === null) left.push('  what it may decide alone  vigivela policy');
  const alone = policy.accepted?.rules.deliversByItself === true && config.delivery.way !== 'directory';
  if (left.length > 0) out(`\n${alone ? 'You can add:' : 'Until you set these, orders ask you:'}\n${left.join('\n')}`);
  if (asks && config.executor !== null) {
    out('\nTo place an order: vigivela submit "<what you want>"');
    if (!existsSync(join(root, SKILL_FILE))) out('To place orders from a conversation in Claude Code or Codex CLI: vigivela skill');
  }
}

// Whether Vigivela may start, check and deliver by itself. Asked where that can be: the results have a place of their own
// until the owner takes them in, the project has no rules of its own in a file, and a wall is in force.
async function askByItself(root: string, config: ConfigView, policy: PolicyView): Promise<PolicyView> {
  if (!policy.asking || policy.file.status !== 'missing' || !policy.wallInForce) return policy;
  const now = policy.accepted?.rules.deliversByItself === true;
  const accept = (digest: string): Promise<PolicyView> => call<PolicyView>('policy.accept', { cwd: root, digest, basic: true, requester: currentUser() });
  out('\nMay Vigivela start, check and deliver the orders of this project by itself?');
  out('  yes  It asks what is unclear when you place an order, and then works without you. The AI looks at each result twice');
  out('       before you get it, and you decide at the end whether to take it in.');
  out('  no   You are asked before each start and after each result.');
  if (!now) out(`  With yes, the AI that looks at results is tried first, in the background: a few minutes of ${config.executor === null ? 'its use' : payer(config.executor.billingSource)}.`);
  const yes = await yesNo(now ? '  It does now. Keep it so? [Y/n] ' : '  [Y/n] ', true);
  if (yes === null || yes === now) return policy;
  if (!yes && policy.accepted === null) return policy;
  const accepted = await accept(yes ? policy.basic.digest : policy.asking.digest);
  out(yes ? '  Recorded. vigivela policy shows the rules, and changes them.' : '  Recorded: you are asked from now on.');
  return accepted;
}
