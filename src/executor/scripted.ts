// A deterministic executor for tests and drills. It replaces only the external
// executor: storage, authorization, workflow and acceptance checks stay real.
//
// The script is a JSON file named by VIGIVELA_TEST_EXECUTOR:
//
//   { "name": "scripted", "version": "1", "capabilities": ["workspace.write"],
//     "scenarios": [ { "match": "<substring of the request>",
//                      "intake": [Step, ...], "execute": [Step, ...] } ] }
//
// The n-th intake (or execute) call for an order revision uses step n. The
// attempt number comes from the service database, so a restarted service picks
// the same step. Step is one of:
//   { "respond": "question", "question", "expectedDecision", "evidence"?, "usage"? }
//   { "respond": "proposal", "proposal": WorkOrderProposal, "usage"? }
//   { "respond": "change", "proposal": WorkOrderProposal, "reason", "usage"? }
//                             -- during execution: a `result` proposing a new agreement
//   { "respond": "artifacts", "files": [{ "path", "content" }], "summary"?, "usage"?, "usageCallbacks"?,
//     "afterAbort"?: true,          -- act only once the service aborts the call (an obsolete worker)
//     "spawn"?: [argv...],          -- first run this process through the service and wait for it;
//                                    when stopped, return at once, or with "spawnWaits": true keep
//                                    waiting until the process exits
//     "ignorePublishErrors"?: true, -- report success even when a write is refused
//     "tamper"?: [{ "path", "content" }] } -- afterwards, write these files directly into the
//                                            workspace, bypassing publish (as an agent with
//                                            workspace access could)
//   { "respond": "unavailable", "reason", "detail" }
//   { "respond": "error", "message", "retryable" }
//   { "respond": "wait" }   -- runs until the service aborts the call
//   { "when": { "contextContains"?: text, "answerContains"?: text, "revision"?: number,
//               "returnReasonContains"?: text }, "then": Step, "else": Step }
import { readFileSync, writeFileSync } from 'node:fs';
import { VigivelaError } from '../core/errors.ts';
import { resolveForWrite } from '../core/workspace.ts';
import type { ExecutorAdapter, ExecutorPurpose, ExecutorRequest, ExecutorResponse, ExecutorTools } from './adapter.ts';
import { parseUsageEntry } from './adapter.ts';

type Step = Record<string, unknown>;

interface Scenario {
  match: string;
  intake: Step[];
  execute: Step[];
}

function bad(path: string, message: string): never {
  throw new VigivelaError('invalid_request', `Test executor script ${path}: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function steps(value: unknown, path: string, field: string): Step[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(isRecord)) bad(path, `${field} must be an array of steps`);
  return value;
}

function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

export class ScriptedExecutor implements ExecutorAdapter {
  readonly name: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  private readonly scenarios: Scenario[];

  constructor(name: string, version: string, capabilities: string[], scenarios: Scenario[]) {
    this.name = name;
    this.version = version;
    this.capabilities = capabilities;
    this.scenarios = scenarios;
  }

  static load(path: string): ScriptedExecutor {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      bad(path, `cannot read it as JSON (${(error as Error).message})`);
    }
    if (!isRecord(parsed)) bad(path, 'must be a JSON object');
    const name = typeof parsed.name === 'string' ? parsed.name : 'scripted';
    const version = typeof parsed.version === 'string' ? parsed.version : '1';
    const capabilities = parsed.capabilities ?? [];
    if (!Array.isArray(capabilities) || !capabilities.every((c) => typeof c === 'string')) {
      bad(path, 'capabilities must be an array of strings');
    }
    if (!Array.isArray(parsed.scenarios)) bad(path, 'scenarios must be an array');
    const scenarios = parsed.scenarios.map((s, i) => {
      if (!isRecord(s) || typeof s.match !== 'string' || s.match === '') bad(path, `scenarios[${i}].match must be a non-empty string`);
      return {
        match: s.match,
        intake: steps(s.intake, path, `scenarios[${i}].intake`),
        execute: steps(s.execute, path, `scenarios[${i}].execute`),
      };
    });
    return new ScriptedExecutor(name, version, capabilities as string[], scenarios);
  }

  private pick(request: ExecutorRequest): Step | string {
    const scenario = this.scenarios.find((s) => request.originalRequest.includes(s.match));
    if (!scenario) return `no scenario matches the request`;
    const list = scenario[request.purpose satisfies ExecutorPurpose];
    let step: unknown = list[request.attempt - 1];
    if (step === undefined) return `the scenario "${scenario.match}" has no ${request.purpose} step ${request.attempt}`;
    // Resolve conditions against what the executor was given.
    while (isRecord(step) && isRecord(step.when)) {
      const when = step.when;
      const context = request.context.map((c) => c.content).join('\n');
      const answers = request.answers.map((a) => a.answer).join('\n');
      const holds =
        (typeof when.contextContains !== 'string' || context.includes(when.contextContains)) &&
        (typeof when.answerContains !== 'string' || answers.includes(when.answerContains)) &&
        (typeof when.revision !== 'number' || request.revision === when.revision) &&
        (typeof when.returnReasonContains !== 'string' || (request.returnReason ?? '').includes(when.returnReasonContains));
      step = holds ? step.then : step.else;
    }
    if (!isRecord(step)) return `step ${request.attempt} resolves to nothing`;
    return step;
  }

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    const step = this.pick(request);
    if (typeof step === 'string') return { kind: 'error', message: `Scripted executor: ${step}.`, retryable: false, usage: [] };
    // The service validates the full response shape; the script is test data.
    const usage = Array.isArray(step.usage) ? step.usage.map((u, i) => parseUsageEntry(u, `usage[${i}]`)) : [];
    switch (step.respond) {
      case 'question':
        return {
          kind: 'needsDecision',
          question: String(step.question),
          evidence: Array.isArray(step.evidence) ? step.evidence.map(String) : [],
          expectedDecision: String(step.expectedDecision ?? 'An answer to the question.'),
          usage,
        };
      case 'proposal':
        return { kind: 'result', proposal: step.proposal as never, artifacts: [], summary: null, usage };
      case 'change':
        return { kind: 'result', proposal: step.proposal as never, artifacts: [], summary: typeof step.reason === 'string' ? step.reason : null, usage };
      case 'artifacts': {
        if (step.afterAbort === true) await waitForAbort(signal);
        if (Array.isArray(step.spawn)) {
          // Like an adapter that returns as soon as it is stopped, without waiting
          // for its process: ending the process is the service's job.
          const child = tools.spawn(step.spawn.map(String));
          const exit = step.spawnWaits === true ? await child.exited : await Promise.race([child.exited, waitForAbort(signal).then(() => null)]);
          if (exit === null || signal.aborted) return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage };
          if (exit.code !== 0) return { kind: 'error', message: `The executor process ended with ${exit.code ?? exit.signal}.`, retryable: false, usage };
        }
        const files = Array.isArray(step.files) ? step.files : [];
        const published: string[] = [];
        for (const file of files) {
          if (!isRecord(file)) continue;
          try {
            const ref = await tools.publish(String(file.path), String(file.content));
            published.push(ref.path);
          } catch (error) {
            if (step.ignorePublishErrors !== true) throw error;
            published.push(String(file.path));
          }
        }
        if (Array.isArray(step.tamper)) {
          for (const file of step.tamper) {
            if (isRecord(file)) writeFileSync(resolveForWrite(request.workspace, String(file.path)), String(file.content));
          }
        }
        if (Array.isArray(step.usageCallbacks)) {
          for (const [i, entry] of step.usageCallbacks.entries()) tools.reportUsage(parseUsageEntry(entry, `usageCallbacks[${i}]`));
        }
        return { kind: 'result', proposal: null, artifacts: published, summary: typeof step.summary === 'string' ? step.summary : null, usage };
      }
      case 'unavailable':
        return { kind: 'unavailable', reason: String(step.reason) as never, detail: String(step.detail ?? ''), usage };
      case 'error':
        return { kind: 'error', message: String(step.message), retryable: step.retryable === true, usage };
      case 'wait':
        await waitForAbort(signal);
        return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage };
      default:
        return { kind: 'error', message: `Scripted executor: unknown respond "${String(step.respond)}".`, retryable: false, usage };
    }
  }
}
