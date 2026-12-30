// Which executor works a project's orders.
//
// A service started with the scripted test executor uses it for every
// project. Otherwise each project is worked by the executor its owner chose
// (`vigivela config executor`), with the settings they agreed to; a project
// whose owner chose none has no executor and its orders wait where they are.
import { attemptsOf } from '../engine/policy.ts';
import { VERSION as SDK_VERSION } from '@anthropic-ai/sdk/version';
import type { ExecutorChoice, MachineConnection, PolicyRules } from '../core/contracts.ts';
import type { Engine, ExecutorSource } from '../engine/engine.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { callLimitSeconds, CLAUDE_CODE, CLAUDE_CODE_HOSTS, CLAUDE_CODE_TOOLS, ClaudeCodeExecutor, type ClaudeCodeHost, type ClaudeCodeProbe } from '../executor/claude-code.ts';
import { CredentialError, KEY_FILE_HINT, storesFound, type CredentialReader } from '../executor/credentials.ts';
import { MODEL_API, MODEL_API_TOOLS, ModelApiExecutor, modelBillingSource, modelEndpoint } from '../executor/model-api.ts';
import { RUN_CHECK } from '../executor/brief.ts';
import { CODEX_CLI, CODEX_TOOLS, CodexExecutor } from '../executor/codex.ts';
import { CODEX_LOGIN_PENDING } from '../executor/codex-login.ts';
import type { CodexAccount } from './codex-account.ts';
import type { Database } from '../store/database.ts';
import { latestExecutorChoice, type ExecutorChoiceRow } from '../store/executors.ts';
import { getProjectById } from '../store/projects.ts';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_CALL_TIMEOUT_SECONDS = 1800;

export interface Connections {
  claudeCode: ClaudeCodeHost;
  modelApi: MachineConnection;
  codex?: MachineConnection;
  list: MachineConnection[];
}

// What stands between a project's chosen executor and its orders. `note` is
// the sentence `vigivela config` shows; `summary` and `remedy` are what
// `vigivela doctor` shows: a reason, and the one thing to do.
export interface ChoiceProblem {
  note: string;
  summary: string;
  remedy: string;
}

// A remedy never tells the owner to turn the wall off: that is not a repair.
export function withoutWallOff(text: string): string {
  const cut = text.replace(/,?\s+or\s+(?:run the service\s+)?with VIGIVELA_WALL=off.*$/s, '').trim();
  return /[.!?)]$/.test(cut) ? cut : `${cut}.`;
}

export function choiceProblems(engine: Engine, choice: ExecutorChoice | null, connections: Connections): ChoiceProblem[] {
  const problems: ChoiceProblem[] = [];
  if (choice?.executor === CLAUDE_CODE) {
    const host = connections.claudeCode;
    if (host.status !== 'ready') {
      problems.push({
        note: `Claude Code cannot be used now, so orders wait: ${host.detail ?? host.status}`,
        summary: `Claude Code cannot be used now (${host.status.replaceAll('_', ' ')}), so orders wait.`,
        remedy: host.status === 'not_installed' ? 'Install Claude Code so that the service finds the program "claude", then log in as the user the service runs as.' : withoutWallOff(host.detail ?? host.status),
      });
    } else if (host.billingSource !== choice.billingSource) {
      problems.push({
        note: `Claude Code would now be paid for by ${host.billingSource}; it was chosen with ${choice.billingSource}. Orders wait until that billing source is back, or until you choose the executor again with the new one.`,
        summary: `Claude Code would now be paid for by ${host.billingSource}; it was chosen with ${choice.billingSource}, so orders wait.`,
        remedy: `Agree to the new payer with vigivela config executor ${CLAUDE_CODE} --billing ${host.billingSource}, or restore ${choice.billingSource}.`,
      });
    }
    const refused = engine.wallRefuses('Claude Code', CLAUDE_CODE_HOSTS);
    if (refused !== null) {
      problems.push({ note: `Orders wait: ${refused}`, summary: 'The wall in force does not let Claude Code work, so orders wait.', remedy: withoutWallOff(refused) });
    }
  }
  if (choice?.executor === MODEL_API) {
    const found = connections.modelApi;
    if (found.status !== 'ready') {
      problems.push({
        note: `The model API cannot be used now, so orders wait: ${found.detail ?? found.status}`,
        summary: `The model API cannot be used now (${found.status.replaceAll('_', ' ')}), so orders wait.`,
        remedy: withoutWallOff(found.detail ?? found.status),
      });
    } else if (found.billingSource !== choice.billingSource) {
      problems.push({
        note: `The model API would now be paid for by ${found.billingSource}; it was chosen with ${choice.billingSource}. Orders wait until that is back, or until you choose the executor again with the new one.`,
        summary: `The model API would now be paid for by ${found.billingSource}; it was chosen with ${choice.billingSource}, so orders wait.`,
        remedy: `Restore ${choice.billingSource}, or agree to the new payer: vigivela config executor ${MODEL_API} --credential ${choice.credential ?? '<store>:<name>'} --billing ${found.billingSource}.`,
      });
    }
  }
  if (choice?.executor === CODEX_CLI) {
    const host = connections.codex;
    if (!host || host.status !== 'ready') {
      const reason = host?.detail ?? CODEX_LOGIN_PENDING;
      problems.push({ note: reason, summary: 'Codex CLI cannot be used now.', remedy: reason });
    } else if (host.billingSource !== choice.billingSource) {
      problems.push({ note: 'Codex CLI would now be paid for by a different subscription.', summary: 'The Codex payer differs from the agreement.', remedy: 'Restore the agreed payer or choose Codex again with the payer shown.' });
    }
  }
  return problems;
}

export class ExecutorRegistry {
  private readonly db: Database;
  // The scripted test executor, when the service was started with one.
  readonly fixed: ExecutorAdapter | null;
  private readonly probeClaudeCode: ClaudeCodeProbe;
  private readonly codex: CodexAccount | undefined;
  // Reads the key a reference names from its store.
  readonly readCredential: CredentialReader;
  // The service's environment: where the model is called, and where the stores' programs are.
  readonly env: NodeJS.ProcessEnv;
  // One adapter per choice, so that what it learned of the program is kept between calls.
  private readonly made = new Map<string, { choiceId: string; adapter: ExecutorAdapter }>();

  constructor(db: Database, fixed: ExecutorAdapter | null, probeClaudeCode: ClaudeCodeProbe, readCredential: CredentialReader, env: NodeJS.ProcessEnv, codex?: CodexAccount) {
    this.db = db;
    this.fixed = fixed;
    this.probeClaudeCode = probeClaudeCode;
    this.codex = codex;
    this.readCredential = readCredential;
    this.env = env;
  }

  readonly source: ExecutorSource = (projectId) => {
    if (this.fixed) return this.fixed;
    const choice = latestExecutorChoice(this.db, projectId);
    if (!choice || choice.settings === null) return null;
    const known = this.made.get(projectId);
    if (known?.choiceId === choice.choiceId) return known.adapter;
    let adapter: ExecutorAdapter;
    if (choice.executor === CLAUDE_CODE) adapter = new ClaudeCodeExecutor({ ...choice.settings, callTimeoutSeconds: callLimitSeconds(choice.settings.callTimeoutSeconds, this.env) }, this.probeClaudeCode);
    else if (choice.executor === CODEX_CLI && this.codex) adapter = new CodexExecutor(choice.settings, async () => this.codex!.launch(), () => this.codex!.facts(), () => this.codex!.models());
    else if (choice.executor === MODEL_API && choice.settings.credential !== undefined) {
      // A role call reads the key from the project's own files: the adapter is made for this project and given its root, which never changes.
      const root = getProjectById(this.db, projectId)?.root;
      if (root === undefined) return null;
      adapter = new ModelApiExecutor({ ...choice.settings, credential: choice.settings.credential }, root, this.readCredential, this.env);
    } else return null;
    this.made.set(projectId, { choiceId: choice.choiceId, adapter });
    return adapter;
  };

  // The model API as it stands for one project: it is ready once the project
  // names where its key is kept and that key can be read now.
  private async modelApi(projectId: string | null, choice: ExecutorChoiceRow | undefined): Promise<MachineConnection> {
    const base = { executor: MODEL_API, program: null, version: `sdk ${SDK_VERSION}`, billingSource: null };
    const endpoint = modelEndpoint(this.env);
    if ('problem' in endpoint) return { ...base, status: 'unavailable', detail: endpoint.problem };
    const credential = choice?.executor === MODEL_API ? choice.settings?.credential : undefined;
    if (credential === undefined) {
      return {
        ...base,
        status: 'login_required',
        detail: `It is called with a key the project names by where it is kept: vigivela config executor ${MODEL_API} --credential <store>:<name>. Stores the service can read on this machine: ${storesFound(this.env).join(', ')}. ${KEY_FILE_HINT}`,
      };
    }
    const root = projectId === null ? undefined : getProjectById(this.db, projectId)?.root;
    if (root === undefined) return { ...base, status: 'unavailable', detail: 'The project is not registered.' };
    try {
      await this.readCredential(credential, root);
    } catch (error) {
      if (!(error instanceof CredentialError)) throw error;
      return { ...base, status: 'login_required', detail: error.message };
    }
    return { ...base, status: 'ready', billingSource: modelBillingSource(credential, endpoint), detail: null };
  }

  // What is on this machine now, as it stands for the project; null: for no project.
  async connections(projectId: string | null): Promise<Connections> {
    const [claudeCode, modelApi] = await Promise.all([this.probeClaudeCode(), this.modelApi(projectId, projectId === null ? undefined : latestExecutorChoice(this.db, projectId))]);
    // Once Codex is released it is reported even when it cannot be used, with the reason, so doctor and the choice of executor tell it.
    const codex = this.codex && (this.codex.enabled || !this.codex.closed) ? { executor: CODEX_CLI, ...await this.codex.look() } : undefined;
    return { claudeCode, modelApi, ...(codex ? { codex } : {}), list: [{ executor: CLAUDE_CODE, ...claudeCode }, modelApi, ...(codex ? [codex] : [])] };
  }
}

// The choice in force as the owner sees it; null when there is none or it was taken away.
// `rules`: the accepted ones of the project, which settle the number of attempts where the owner named none.
export function choiceView(row: ExecutorChoiceRow | undefined, rules: PolicyRules | null = null): ExecutorChoice | null {
  if (!row || row.settings === null) return null;
  const mediated = row.executor === MODEL_API;
  const tools = mediated ? MODEL_API_TOOLS : row.executor === CODEX_CLI ? CODEX_TOOLS : CLAUDE_CODE_TOOLS;
  return {
    executor: row.executor,
    model: row.settings.model,
    planningModel: row.settings.planningModel ?? null,
    lighterWork: row.settings.lighterWork === true,
    strongerWork: row.settings.strongerWork === true,
    billingSource: row.settings.billingSource,
    credential: row.settings.credential ?? null,
    budget: { ...row.settings.budget, maxAttempts: attemptsOf(row.settings, rules) },
    attemptsNamed: row.settings.attemptsNamed !== false,
    callTimeoutSeconds: row.settings.callTimeoutSeconds,
    // The worker may also have the project's accepted checks run, by name.
    permissions: { intake: [...tools.intake], execute: [...tools.execute, RUN_CHECK] },
    writes: mediated ? 'mediated' : 'work_copy',
    chosenBy: row.chosenBy,
    chosenAt: row.chosenAt,
  };
}
