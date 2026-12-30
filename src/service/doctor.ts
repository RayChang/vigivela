// `vigivela doctor`: what stands in the way of an order on this machine and,
// in a registered project, of that project's orders. It runs in the service,
// because the service's environment counts and not the shell's. It reads and
// changes nothing: no file, no row. No finding names a directory of the
// machine, a key's value or an account; a credential appears as its
// reference, and who pays as `vigivela config` shows it.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { SCHEMA_VERSION, type DoctorFinding, type DoctorView, type ExecutorChoice, type MachineFinding } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { USAGE_CREDITS_NOTE, USAGE_CREDITS_REMEDY, type ListParams, type LoginShowResult } from '../core/protocol.ts';
import { VERSION } from '../core/version.ts';
import { capitalized, howFarWords, notifyProgram, pageRemedy, staleWords } from '../core/words.ts';
import { INSTALL_BROWSER } from '../engine/browser.ts';
import { testsHere } from '../engine/tests-here.ts';
import { findProgram } from '../engine/wall.ts';
import { CLAUDE_CODE, CLAUDE_CODE_HOSTS } from '../executor/claude-code.ts';
import { checkClaudeLogin } from '../executor/claude-login.ts';
import { MODEL_API } from '../executor/model-api.ts';
import { CHECKS_FILE } from '../project/checks-file.ts';
import { locksIn, staleIn } from '../project/packages.ts';
import { POLICY_FILE } from '../project/policy-file.ts';
import { lastChecksNotGiven } from '../store/engine.ts';
import { activeHold } from '../store/login-holds.ts';
import { lastChangeOf, latestMachineSettings } from '../store/machine.ts';
import { lastNoticeSince } from '../store/notices.ts';
import type { ProjectRow } from '../store/projects.ts';
import { lastTry } from '../store/checks.ts';
import { somethingToFind } from './checks-found.ts';
import { checksView, policyView, projectChoice, requireProject, type ServiceContext } from './handlers.ts';
import { choiceProblems, withoutWallOff, type Connections } from './executors.ts';

// A finding about the machine by its name, so that the page can say it in its owner's language (src/web/words.ts).
const named = (code: MachineFinding, facts: Record<string, string>, finding: DoctorFinding): DoctorFinding => ({ ...finding, code, facts });
const CLAUDE = 'Claude Code';
const ok = (check: DoctorFinding['check'], subject: string | null, summary: string): DoctorFinding => ({ check, subject, level: 'ok', summary, remedy: null });
const found = (check: DoctorFinding['check'], subject: string | null, level: 'attention' | 'problem', summary: string, remedy: string): DoctorFinding => ({
  check,
  subject,
  level,
  summary,
  remedy,
});

function wallFinding(ctx: ServiceContext): DoctorFinding {
  const { mode, detail } = ctx.health.containment;
  if (mode === 'bwrap') return named('wall_on', { by: 'bubblewrap' }, ok('wall', null, 'The wall is in force (bubblewrap).'));
  if (mode === 'srt') return named('wall_on', { by: 'sandbox runtime' }, ok('wall', null, 'The wall is in force (sandbox runtime).'));
  if (mode === 'off') {
    return named('wall_off', {}, found(
      'wall',
      null,
      'attention',
      'The wall is turned off by its owner: every gate of every order is a person\'s.',
      'To have the wall, start the service without VIGIVELA_WALL=off (vigivela service stop; the next command starts it).',
    ));
  }
  const refused = withoutWallOff(ctx.engine.wallRefuses('Vigivela', []) ?? detail ?? 'No wall can be set up.');
  // The wall's own words: the cause in brackets, then what to install or do.
  const after = refused.indexOf(').');
  const remedy = after >= 0 ? refused.slice(after + 2).trim() : refused;
  return named('wall_missing', {}, found('wall', null, 'problem', `No wall can be set up (${detail ?? 'the reason is not known'}), so the service starts no coding agent, no check and no comparison.`, remedy === '' ? refused : remedy));
}

function claudeFinding(ctx: ServiceContext, connections: Connections, others: boolean): { finding: DoctorFinding; usable: boolean } {
  const fixed = ctx.executors.fixed;
  if (fixed) return { finding: named('test_executor', { name: fixed.name }, ok('executor', CLAUDE_CODE, `The service runs with the test executor "${fixed.name}", which works every project.`)), usable: true };
  const host = connections.claudeCode;
  const level = others ? 'attention' : 'problem';
  if (host.status === 'not_installed') {
    return {
      finding: named('agent_missing', { agent: CLAUDE }, found('executor', CLAUDE_CODE, level, 'Claude Code is not installed for the service.', 'Install Claude Code so that the service finds the program "claude", then log in as the user the service runs as.')),
      usable: false,
    };
  }
  if (host.status !== 'ready') {
    return {
      finding: named(host.status === 'login_required' ? 'agent_login' : 'agent_unusable', { agent: CLAUDE }, found('executor', CLAUDE_CODE, level, `Claude Code ${host.version ?? ''} is installed but cannot be used (${host.status.replaceAll('_', ' ')}).`.replace('  ', ' '), withoutWallOff(host.detail ?? host.status))),
      usable: false,
    };
  }
  const refused = ctx.engine.wallRefuses('Claude Code', CLAUDE_CODE_HOSTS);
  const base = `Claude Code ${host.version ?? ''}, paid for by ${host.billingSource ?? 'unknown'}`.replace('  ', ' ');
  if (refused !== null) {
    const remedy = ctx.health.containment.mode === 'unavailable' ? 'Set up the wall first (see the wall line).' : withoutWallOff(refused);
    return { finding: named('agent_walled_out', { agent: CLAUDE }, found('executor', CLAUDE_CODE, level, `${base}; it cannot work behind the wall here.`, remedy)), usable: false };
  }
  return { finding: named('agent_ready', { agent: CLAUDE, version: host.version ?? '', payer: host.billingSource ?? 'unknown' }, ok('executor', CLAUDE_CODE, `${base}; it can work behind the wall here.`)), usable: true };
}

// `chosen`: the project is worked by the model API, so it names where the key is kept.
function modelApiFinding(connections: Connections, chosen: boolean): DoctorFinding {
  const api = connections.modelApi;
  if (api.status === 'ready') return named('model_api_ready', { payer: api.billingSource ?? 'unknown' }, ok('executor', MODEL_API, `The model API (${api.version ?? 'sdk'}) is ready, paid for by ${api.billingSource ?? 'unknown'}.`));
  if (api.status === 'login_required' && !chosen) {
    return named('model_api_no_key', {}, found('executor', MODEL_API, 'attention', 'The model API needs a key.', `To use it in a project, name where its key is kept: vigivela config executor ${MODEL_API} --credential <store>:<name>.`));
  }
  if (api.status === 'login_required') return named('model_api_key_lost', {}, found('executor', MODEL_API, 'attention', 'The model API has a key reference whose key cannot be read.', withoutWallOff(api.detail ?? 'The key cannot be read.')));
  return named('model_api_unusable', {}, found('executor', MODEL_API, 'attention', `The model API cannot be used (${api.status.replaceAll('_', ' ')}).`, withoutWallOff(api.detail ?? api.status)));
}

// `toFind`: commands of the project look like its checks, and none is accepted.
function projectFindings(ctx: ServiceContext, project: ProjectRow, choice: ExecutorChoice | null, connections: Connections, toFind: boolean): { findings: DoctorFinding[]; executorOk: boolean; testsRun: boolean } {
  const findings: DoctorFinding[] = [ok('project', project.projectId, `The directory is in the registered project ${project.projectId}.`)];
  let executorOk = false;
  // Not that they pass: whether they can run on this machine at all.
  let testsRun = true;
  const fixed = ctx.executors.fixed;
  if (fixed) {
    executorOk = true;
    findings.push(ok('project_executor', fixed.name, `The service runs with the test executor "${fixed.name}", which works the orders of every project.`));
  } else if (!choice) {
    findings.push(found('project_executor', null, 'problem', 'No executor is chosen for this project, so its orders wait.', `Choose one: vigivela config executor <name> (${CLAUDE_CODE} or ${MODEL_API}; vigivela config shows who pays).`));
  } else {
    const problems = choiceProblems(ctx.engine, choice, connections);
    const [first] = problems;
    if (!first) {
      executorOk = true;
      findings.push(ok('project_executor', choice.executor, `${choice.executor} is chosen and ready, paid for by ${choice.billingSource}, as agreed.`));
    } else {
      findings.push(found('project_executor', choice.executor, 'problem', first.summary, first.remedy));
    }
  }
  const checks = checksView(ctx.db, project);
  const last = lastTry(ctx.db, project.projectId);
  const tests = testsHere(last, (checks.accepted?.checks ?? []).map((check) => check.name));
  if (tests !== null) {
    const why = tests.failed.length === 0 ? (tests.problem ?? '') : tests.failed.map((r) => `${r.name}: ${r.failed?.say ?? ''}`).join(' ');
    const when = `when they were tried on ${(last?.endedAt ?? '').slice(0, 10)}`;
    testsRun = tests.can !== 'not';
    findings.push(
      tests.can === 'not'
        ? found('checks', CHECKS_FILE, 'problem', `The project's tests cannot run here, so no result is tested (as seen ${when}). ${why}`, 'Put that right, then have them tried again: vigivela checks find.')
        : tests.can === 'fail'
          ? found('checks', CHECKS_FILE, 'attention', `The project's tests did not pass here ${when}, so no order runs them. ${why}`, 'Once they pass on the project itself: vigivela checks find.')
          : found('checks', CHECKS_FILE, 'attention', `Some of the project's tests did not pass ${when}, and no order runs those. ${why}`, 'Once they pass here: vigivela checks find.'),
    );
  }
  if (tests !== null && checks.accepted === null) {
    // Said above, with the reason.
  } else if (checks.accepted === null) {
    const remedy = toFind
      ? 'Some commands of the project look like its checks. To have them tried, and to use those that pass: vigivela checks find.'
      : `Nothing in the project looks like one of its checks yet: vigivela checks find looks again. Or describe some in ${CHECKS_FILE} and accept them: vigivela checks accept.`;
    findings.push(found('checks', CHECKS_FILE, 'attention', 'No checks are accepted, so results are judged by reading alone.', checks.file.status === 'missing' ? remedy : 'Look at them and accept them: vigivela checks, then vigivela checks accept.'));
  } else if (!checks.upToDate) {
    findings.push(found('checks', CHECKS_FILE, 'attention', 'The checks file changed since it was accepted; the accepted copy is still the one in force.', 'Look at the file and accept it again: vigivela checks, then vigivela checks accept.'));
  } else findings.push(ok('checks', CHECKS_FILE, 'The checks file is the one that was accepted.'));
  const page = ctx.engine.pageStanding(project.projectId);
  if (page === 'ready') findings.push(ok('checks', null, 'The project has no end-to-end tests of its own, so the evaluator can open its page in a browser.'));
  else if (page !== null) {
    findings.push(found('checks', null, 'attention', 'The project has no end-to-end tests of its own, and there is no browser here in which the evaluator could open its page: what shows there is left to you.', INSTALL_BROWSER));
  }
  const stale = staleIn(locksIn(project.root), project.root);
  if (stale !== null) findings.push(found('checks', stale.lock, 'attention', `${capitalized(staleWords(stale))}. A check of an order can fail for that alone.`, `Install them: ${stale.install}. An order under way has them from its next try on.`));
  const policy = policyView(ctx, project);
  if (policy.accepted === null) {
    findings.push(found('policy', POLICY_FILE, 'attention', 'No policy is accepted: every decision is a person\'s.', 'To let the service decide some of them, see the rules and how to accept them: vigivela policy.'));
  } else if (!policy.upToDate) {
    findings.push(found('policy', POLICY_FILE, 'attention', 'The policy changed since it was accepted; the accepted copy is still the one in force.', 'See what changed and how to accept it: vigivela policy.'));
  } else findings.push(ok('policy', POLICY_FILE, 'The policy is the one that was accepted.'));
  // A note: fewer steps than there are is the owner's choice.
  if (policy.reach) findings.push(ok('policy', POLICY_FILE, howFarWords(policy.reach)));
  return { findings, executorOk, testsRun };
}

// The program that tells the owner of a waiting order. Never a problem: orders run without it, and can stand still for
// days while nobody knows.
function noticeFinding(ctx: ServiceContext): DoctorFinding {
  const notify = latestMachineSettings(ctx.db)?.notify ?? null;
  if (notify === null) {
    return named('notify_none', {}, found('notice', null, 'attention', 'No program is named that tells you of a waiting order.', 'To be told, write a program vigivela-notify-<name> and name it: vigivela setup --notify <name> (the README has one to copy for a Mac). Until then "vigivela list" shows a waiting order, and "vigivela wait" ends when there is one.'));
  }
  const program = notifyProgram(notify);
  const again = `vigivela setup --notify ${notify}`;
  if (findProgram(program, process.env.PATH) === null) {
    return named('notify_gone', { program }, found('notice', program, 'attention', `"${program}" is not found on the PATH of the service any more, so nothing tells you of a waiting order.`, `Put it back, or name another with vigivela setup --notify <name>. "vigivela wait" tells you without one.`));
  }
  const since = lastChangeOf(ctx.db, 'notify_program')?.changedAt ?? '';
  const last = lastNoticeSince(ctx.db, since);
  if (last === undefined) return named('notify_tried', { program, at: since }, ok('notice', program, `"${program}" tells you of a waiting order; its trial went through on ${since}, and no order has waited since.`));
  if (last.outcome === 'sent') return named('notify_sent', { program, at: last.endedAt ?? last.begunAt }, ok('notice', program, `"${program}" tells you of a waiting order; it last did on ${last.endedAt}.`));
  const why = last.outcome === 'timed_out' ? 'it was still running at its time limit' : last.outcome === 'cut_short' ? 'the service stopped while it ran' : 'it ended with an error';
  return named('notify_failed', { program, at: last.begunAt }, found('notice', program, 'attention', `The last notice did not go through (${last.begunAt}, order ${last.orderId}): ${why}.`, `To try "${program}" again: ${again}. The order is still in vigivela list.`));
}

// The page of this service (src/service/dashboard.ts). Never a problem: orders run without it.
function dashboardFinding(ctx: ServiceContext): DoctorFinding {
  const view = ctx.dashboard.view();
  const { status, port, address, detail } = view;
  if (status === 'open') return named('page_open', { address: address ?? '' }, ok('dashboard', null, `The page is at ${address}. To open it: vigivela dashboard.`));
  if (status === 'off') return named('page_off', {}, ok('dashboard', null, 'The page is turned off.'));
  return named('page_closed', port === null ? {} : { port: String(port) }, found('dashboard', null, 'attention', `The page is not open. ${detail}`, pageRemedy(view)));
}

const inForce = (ctx: ServiceContext): boolean => ctx.health.containment.mode === 'bwrap' || ctx.health.containment.mode === 'srt';
const loginPaths = (ctx: ServiceContext): { stateDir: string; runtimeDir: string } => ({ stateDir: ctx.health.stateDir, runtimeDir: dirname(ctx.health.socketPath) });

// Vigivela's own login of Claude Code, as setup asks for it: where it is and whether the place may be used. The
// login file is looked for and never opened.
export async function handleLoginShow(ctx: ServiceContext): Promise<LoginShowResult> {
  const program = (await ctx.executors.connections(null)).claudeCode.program;
  const check = checkClaudeLogin(process.env, loginPaths(ctx), { create: false });
  const walled = inForce(ctx);
  if (!check.ok) return { schemaVersion: SCHEMA_VERSION, ok: false, dir: null, reason: check.reason, present: false, program, walled };
  return { schemaVersion: SCHEMA_VERSION, ok: true, dir: check.dir, reason: null, present: existsSync(join(check.dir, '.credentials.json')), program, walled };
}

const HOLD_LIFT = 'To lift it, retry an order that waits on it ("vigivela retry <order>"), or run the try-out in "vigivela setup".';

// What stands between Claude Code and the login Vigivela uses for it (with the wall on or off: D11). `blocks`: an order
// would wait. A login file that is missing while the program still says it is logged in is only a thing to look at.
function loginFindings(ctx: ServiceContext, loginRequired: boolean): { findings: DoctorFinding[]; blocks: boolean } {
  const findings: DoctorFinding[] = [];
  let blocks = false;
  const check = checkClaudeLogin(process.env, loginPaths(ctx), { create: false });
  if (!check.ok) {
    blocks = true;
    findings.push(named('login_place', {}, found('executor', 'claude-code-login', 'problem', `Vigivela has no usable login of its own for Claude Code: ${check.reason}`, 'Put that right, then run "vigivela login" to sign in.')));
  } else if (!existsSync(join(check.dir, '.credentials.json'))) {
    blocks = loginRequired;
    findings.push(named('login_missing', {}, found('executor', 'claude-code-login', loginRequired ? 'problem' : 'attention', 'Vigivela has no login of its own for Claude Code yet.', 'Run "vigivela login" to sign in.')));
  }
  const hold = activeHold(ctx.db);
  if (hold !== null && inForce(ctx)) {
    blocks = true;
    const c = hold.cause;
    const where = c.orderId !== null ? `order ${c.orderId}` : c.tryoutId !== null ? `try-out ${c.tryoutId}` : c.canaryRunId != null ? `canary run ${c.canaryRunId}` : 'a call of the service';
    findings.push(
      named('login_held', {}, found('executor', 'claude-code-login-hold', 'problem', `A renewal of Claude Code's login reached a model (set in ${where}), so Vigivela holds the login: no run of Claude Code on a subscription is made until a person decides.`, HOLD_LIFT)),
    );
  }
  return { findings, blocks };
}

// The sign-in of `ant` (a Console organization pays for it) is what Claude Code falls back on with the wall off.
function antFinding(ctx: ServiceContext): DoctorFinding | null {
  if (ctx.health.containment.mode !== 'off') return null;
  let entries: string[];
  try {
    entries = readdirSync(join(process.env.HOME ?? homedir(), '.config', 'anthropic', 'credentials'));
  } catch {
    return null;
  }
  if (entries.length === 0) return null;
  return named('ant_sign_in', {}, found(
    'wall',
    'ant-sign-in',
    'attention',
    'The wall is off and the "ant" command line holds a sign-in for this user: when its own login is missing or has ended, Claude Code falls back on that sign-in, which a Console organization pays for.',
    'Sign out of it ("ant auth logout"), or keep the wall on.',
  ));
}

export async function handleDoctorShow(ctx: ServiceContext, params: ListParams): Promise<DoctorView> {
  let project: ProjectRow | null = null;
  try {
    project = requireProject(ctx.db, params);
  } catch (error) {
    if (!(error instanceof VigivelaError) || error.code !== 'project_not_registered') throw error;
  }
  const connections = await ctx.executors.connections(project?.projectId ?? null);
  const findings: DoctorFinding[] = [named('service_runs', { version: VERSION }, ok('service', null, `The service runs (version ${VERSION}).`)), wallFinding(ctx)];
  // Outside a project the model API has no key to name, so Claude Code is the one that must work; in one, project_executor decides.
  const claude = claudeFinding(ctx, connections, project !== null);
  const choice = project === null ? null : projectChoice(ctx.db, project.projectId);
  findings.push(claude.finding, modelApiFinding(connections, choice?.executor === MODEL_API), noticeFinding(ctx), dashboardFinding(ctx));
  if (connections.codex) {
    const codex = connections.codex;
    findings.push(codex.status === 'ready'
      ? named('agent_ready', { agent: 'Codex CLI', version: codex.version ?? '', payer: codex.billingSource ?? 'unknown' }, ok('executor', 'codex-cli', `Codex CLI ${codex.version} is ready, paid for by ${codex.billingSource}.`))
      : named(codex.status === 'not_installed' ? 'agent_missing' : codex.status === 'login_required' ? 'agent_login' : 'agent_unusable', { agent: 'Codex CLI' }, found('executor', 'codex-cli', 'attention', 'Codex CLI cannot be used.', codex.detail ?? 'Run "vigivela login".')));
  }
  const wallUp = ctx.health.containment.mode !== 'unavailable';
  let ready: boolean;
  if (project === null) ready = wallUp && (claude.usable || connections.codex?.status === 'ready');
  else {
    const mine = projectFindings(ctx, project, choice, connections, await somethingToFind(ctx, project));
    findings.push(...mine.findings);
    ready = wallUp && mine.executorOk && mine.testsRun;
  }
  // Claude Code on a subscription: the usage credits, and the login of Vigivela's own.
  const host = connections.claudeCode;
  const concerned = ctx.executors.fixed === null && (project === null || choice?.executor === CLAUDE_CODE);
  const subscription = concerned && host.status === 'ready' && (host.billingSource ?? '').startsWith('subscription:');
  if (subscription) findings.push(named('credits', {}, found('executor', 'claude-code-credits', 'attention', `Claude Code is paid for by a subscription. ${USAGE_CREDITS_NOTE}`, USAGE_CREDITS_REMEDY)));
  const notGiven = concerned && host.version ? lastChecksNotGiven(ctx.db, CLAUDE_CODE, host.version) : null;
  if (notGiven !== null) {
    findings.push(named('checks_not_given', {}, found('executor', 'claude-code-checks', 'attention', `The agent could not try its own work in its last order: ${notGiven}. The service still runs every check itself, but a fault comes to light a round later.`, 'Nothing has to be done for orders to run. A newer version of Vigivela may know this version of Claude Code.')));
  }
  // Without a login the program cannot say who pays, so the login is looked at then too.
  if (subscription || (concerned && host.status === 'login_required')) {
    const mine = loginFindings(ctx, host.status === 'login_required');
    findings.push(...mine.findings);
    if (mine.blocks) ready = false;
  }
  const ant = antFinding(ctx);
  if (ant !== null) findings.push(ant);
  return { schemaVersion: SCHEMA_VERSION, ready, projectId: project?.projectId ?? null, findings };
}
