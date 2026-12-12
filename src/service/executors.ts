// Which executor works a project's orders.
//
// A service started with the scripted test executor uses it for every
// project. Otherwise each project is worked by the executor its owner chose
// (`vigivela config executor`), with the settings they agreed to; a project
// whose owner chose none has no executor and its orders wait where they are.
import type { ExecutorChoice, MachineConnection } from '../core/contracts.ts';
import type { ExecutorSource } from '../engine/engine.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { CLAUDE_CODE, CLAUDE_CODE_TOOLS, ClaudeCodeExecutor, type ClaudeCodeHost, type ClaudeCodeProbe } from '../executor/claude-code.ts';
import type { Database } from '../store/database.ts';
import { latestExecutorChoice, type ExecutorChoiceRow } from '../store/executors.ts';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_CALL_TIMEOUT_SECONDS = 1800;

export class ExecutorRegistry {
  private readonly db: Database;
  // The scripted test executor, when the service was started with one.
  readonly fixed: ExecutorAdapter | null;
  private readonly probeClaudeCode: ClaudeCodeProbe;
  // One adapter per choice, so that what it learned of the program is kept between calls.
  private readonly made = new Map<string, { choiceId: string; adapter: ExecutorAdapter }>();

  constructor(db: Database, fixed: ExecutorAdapter | null, probeClaudeCode: ClaudeCodeProbe) {
    this.db = db;
    this.fixed = fixed;
    this.probeClaudeCode = probeClaudeCode;
  }

  readonly source: ExecutorSource = (projectId) => {
    if (this.fixed) return this.fixed;
    const choice = latestExecutorChoice(this.db, projectId);
    if (!choice || choice.settings === null || choice.executor !== CLAUDE_CODE) return null;
    const known = this.made.get(projectId);
    if (known?.choiceId === choice.choiceId) return known.adapter;
    const adapter = new ClaudeCodeExecutor(choice.settings, this.probeClaudeCode);
    this.made.set(projectId, { choiceId: choice.choiceId, adapter });
    return adapter;
  };

  // What is on this machine now.
  async connections(): Promise<{ claudeCode: ClaudeCodeHost; list: MachineConnection[] }> {
    const claudeCode = await this.probeClaudeCode();
    return { claudeCode, list: [{ executor: CLAUDE_CODE, ...claudeCode }] };
  }
}

// The choice in force as the owner sees it; null when there is none or it was taken away.
export function choiceView(row: ExecutorChoiceRow | undefined): ExecutorChoice | null {
  if (!row || row.settings === null) return null;
  return {
    executor: row.executor,
    model: row.settings.model,
    billingSource: row.settings.billingSource,
    budget: row.settings.budget,
    callTimeoutSeconds: row.settings.callTimeoutSeconds,
    permissions: { intake: [...CLAUDE_CODE_TOOLS.intake], execute: [...CLAUDE_CODE_TOOLS.execute] },
    chosenBy: row.chosenBy,
    chosenAt: row.chosenAt,
  };
}
