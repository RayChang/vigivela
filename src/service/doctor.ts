// `vigivela doctor`: what stands in the way of an order on this machine and,
// in a registered project, of that project's orders. It runs in the service,
// because the service's environment counts and not the shell's. It reads and
// changes nothing: no file, no row. No finding names a directory of the
// machine, a key's value or an account; a credential appears as its
// reference, and who pays as `vigivela config` shows it.
import { SCHEMA_VERSION, type DoctorFinding, type DoctorView, type ExecutorChoice } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { ListParams } from '../core/protocol.ts';
import { VERSION } from '../core/version.ts';
import { CLAUDE_CODE, CLAUDE_CODE_HOSTS } from '../executor/claude-code.ts';
import { MODEL_API } from '../executor/model-api.ts';
import { CHECKS_FILE } from '../project/checks-file.ts';
import { POLICY_FILE } from '../project/policy-file.ts';
import { latestExecutorChoice } from '../store/executors.ts';
import type { ProjectRow } from '../store/projects.ts';
import { checksView, policyView, requireProject, type ServiceContext } from './handlers.ts';
import { choiceProblems, choiceView, withoutWallOff, type Connections } from './executors.ts';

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
  if (mode === 'bwrap') return ok('wall', null, 'The wall is in force (bubblewrap).');
  if (mode === 'srt') return ok('wall', null, 'The wall is in force (sandbox runtime).');
  if (mode === 'off') {
    return found(
      'wall',
      null,
      'attention',
      'The wall is turned off by its owner: every gate of every order is a person\'s.',
      'To have the wall, start the service without VIGIVELA_WALL=off (vigivela service stop; the next command starts it).',
    );
  }
  const refused = withoutWallOff(ctx.engine.wallRefuses('Vigivela', []) ?? detail ?? 'No wall can be set up.');
  // The wall's own words: the cause in brackets, then what to install or do.
  const after = refused.indexOf(').');
  const remedy = after >= 0 ? refused.slice(after + 2).trim() : refused;
  return found('wall', null, 'problem', `No wall can be set up (${detail ?? 'the reason is not known'}), so the service starts no coding agent, no check and no comparison.`, remedy === '' ? refused : remedy);
}

function claudeFinding(ctx: ServiceContext, connections: Connections, others: boolean): { finding: DoctorFinding; usable: boolean } {
  const fixed = ctx.executors.fixed;
  if (fixed) return { finding: ok('executor', CLAUDE_CODE, `The service runs with the test executor "${fixed.name}", which works every project.`), usable: true };
  const host = connections.claudeCode;
  const level = others ? 'attention' : 'problem';
  if (host.status === 'not_installed') {
    return {
      finding: found('executor', CLAUDE_CODE, level, 'Claude Code is not installed for the service.', 'Install Claude Code so that the service finds the program "claude", then log in as the user the service runs as.'),
      usable: false,
    };
  }
  if (host.status !== 'ready') {
    return {
      finding: found('executor', CLAUDE_CODE, level, `Claude Code ${host.version ?? ''} is installed but cannot be used (${host.status.replaceAll('_', ' ')}).`.replace('  ', ' '), withoutWallOff(host.detail ?? host.status)),
      usable: false,
    };
  }
  const refused = ctx.engine.wallRefuses('Claude Code', CLAUDE_CODE_HOSTS);
  const base = `Claude Code ${host.version ?? ''}, paid for by ${host.billingSource ?? 'unknown'}`.replace('  ', ' ');
  if (refused !== null) {
    const remedy = ctx.health.containment.mode === 'unavailable' ? 'Set up the wall first (see the wall line).' : withoutWallOff(refused);
    return { finding: found('executor', CLAUDE_CODE, level, `${base}; it cannot work behind the wall here.`, remedy), usable: false };
  }
  return { finding: ok('executor', CLAUDE_CODE, `${base}; it can work behind the wall here.`), usable: true };
}

// `named`: the project is worked by the model API, so it names where the key is kept.
function modelApiFinding(connections: Connections, named: boolean): DoctorFinding {
  const api = connections.modelApi;
  if (api.status === 'ready') return ok('executor', MODEL_API, `The model API (${api.version ?? 'sdk'}) is ready, paid for by ${api.billingSource ?? 'unknown'}.`);
  if (api.status === 'login_required' && !named) {
    return found('executor', MODEL_API, 'attention', 'The model API needs a key.', `To use it in a project, name where its key is kept: vigivela config executor ${MODEL_API} --credential <store>:<name>.`);
  }
  if (api.status === 'login_required') return found('executor', MODEL_API, 'attention', 'The model API has a key reference whose key cannot be read.', withoutWallOff(api.detail ?? 'The key cannot be read.'));
  return found('executor', MODEL_API, 'attention', `The model API cannot be used (${api.status.replaceAll('_', ' ')}).`, withoutWallOff(api.detail ?? api.status));
}

function projectFindings(ctx: ServiceContext, project: ProjectRow, choice: ExecutorChoice | null, connections: Connections): { findings: DoctorFinding[]; executorOk: boolean } {
  const findings: DoctorFinding[] = [ok('project', project.projectId, `The directory is in the registered project ${project.projectId}.`)];
  let executorOk = false;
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
  if (checks.accepted === null) {
    findings.push(found('checks', CHECKS_FILE, 'attention', 'No checks are accepted: the service runs no command as an acceptance check.', checks.file.status === 'missing' ? `To have some, describe them in ${CHECKS_FILE} and accept them: vigivela checks accept.` : 'Look at them and accept them: vigivela checks, then vigivela checks accept.'));
  } else if (!checks.upToDate) {
    findings.push(found('checks', CHECKS_FILE, 'attention', 'The checks file changed since it was accepted; the accepted copy is still the one in force.', 'Look at the file and accept it again: vigivela checks, then vigivela checks accept.'));
  } else findings.push(ok('checks', CHECKS_FILE, 'The checks file is the one that was accepted.'));
  const policy = policyView(ctx, project);
  if (policy.accepted === null) {
    findings.push(found('policy', POLICY_FILE, 'attention', 'No policy is accepted: every decision is a person\'s.', 'To let the service decide some of them, see the rules and how to accept them: vigivela policy.'));
  } else if (!policy.upToDate) {
    findings.push(found('policy', POLICY_FILE, 'attention', 'The policy changed since it was accepted; the accepted copy is still the one in force.', 'See what changed and how to accept it: vigivela policy.'));
  } else findings.push(ok('policy', POLICY_FILE, 'The policy is the one that was accepted.'));
  return { findings, executorOk };
}

export async function handleDoctorShow(ctx: ServiceContext, params: ListParams): Promise<DoctorView> {
  let project: ProjectRow | null = null;
  try {
    project = requireProject(ctx.db, params.cwd);
  } catch (error) {
    if (!(error instanceof VigivelaError) || error.code !== 'project_not_registered') throw error;
  }
  const connections = await ctx.executors.connections(project?.projectId ?? null);
  const findings: DoctorFinding[] = [ok('service', null, `The service runs (version ${VERSION}).`), wallFinding(ctx)];
  // Outside a project the model API has no key to name, so Claude Code is the one that must work; in one, project_executor decides.
  const claude = claudeFinding(ctx, connections, project !== null);
  const choice = project === null ? null : choiceView(latestExecutorChoice(ctx.db, project.projectId));
  findings.push(claude.finding, modelApiFinding(connections, choice?.executor === MODEL_API));
  const wallUp = ctx.health.containment.mode !== 'unavailable';
  let ready: boolean;
  if (project === null) ready = wallUp && claude.usable;
  else {
    const mine = projectFindings(ctx, project, choice, connections);
    findings.push(...mine.findings);
    ready = wallUp && mine.executorOk;
  }
  return { schemaVersion: SCHEMA_VERSION, ready, projectId: project?.projectId ?? null, findings };
}
