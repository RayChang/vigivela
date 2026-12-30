// A deterministic executor for tests and drills. It replaces only the external
// executor: storage, authorization, workflow and acceptance checks stay real.
//
// The script is a JSON file named by VIGIVELA_TEST_EXECUTOR:
//
//   { "name": "scripted", "version": "1", "capabilities": ["workspace.write"],
//     "writes"?: "work_copy",   -- like an agent that edits files itself: every execution call
//                                 gets a copy of the project, and steps use "edits"
//     "model"?: "<name>",       -- the model records name a role by
//     "efforts"?: ["medium", ...], -- the levels the model has; without it, all of them
//     "record"?: "<file>",      -- append every request the executor is given to this file, one
//                                 JSON object { "purpose", "request" } a line; a call for the work also carries the
//                                 "model" and the "effort" it was asked with and "twiceTheTime"
//     "trace"?: "<file>",       -- append what the tools of each judging call answered to this file, one
//                                 JSON object { "purpose", "call", "originalRequest", "seen": [text, ...] } a line
//     "roles"?: ["judge", ...], -- the judging roles the executor plays; by default those some
//                                 scenario has steps for
//     "looks"?: [{ "model"?, "effort"?, "step"? }, ...],
//                               -- how the executor looks a second time, in the order they are tried;
//                                  without it, it looks again as it is
//     "weaker"?: ["<model>", ...], -- the models whose answer is no second look
//     "planning"?: "<model>",   -- the model named for the planning: the executor's `planner()` is this one asked as that
//                                 model, and `"when": { "model": name }` tells which of the two a call is asked of
//     "lighter"?: "<model>",    -- the model that may do clear work: the executor's `lighter()` is this one asked as that model
//     "stronger"?: "<model>",   -- the same for large work and work that still comes back: the executor's `stronger()`
//     "scenarios": [ { "match": "<substring of the request>",
//                      "intake": [Step, ...], "execute": [Step, ...],
//                      "negotiate"?: [RoleStep, ...], "judge"?: [RoleStep, ...],
//                      "arbitrate"?: [RoleStep, ...], "resolve"?: [RoleStep, ...],
//                      "second"?: [RoleStep, ...] } ] }  -- what "judge" does as a second look; without it, as the first
//
// The n-th intake (or execute) call for an order revision uses step n. The
// attempt number comes from the service database, so a restarted service picks
// the same step. Step is one of:
//   { "respond": "question", "question", "expectedDecision", "evidence"?, "category"?, "choices"?, "questionIn"?, "usage"? }
//   { "respond": "stop", "condition", "evidence"?, "usage"? }
//                             -- a stop condition of the agreement is met: `stopConditionMet`
//   { "respond": "proposal", "proposal": WorkOrderProposal, "usage"?, "read"?, "list"? }  -- read, list and spawn as in "artifacts"
//   { "respond": "change", "proposal": WorkOrderProposal, "reason", "usage"? }
//                             -- during execution: a `result` proposing a new agreement
//   { "respond": "artifacts", "files": [{ "path", "content" }], "summary"?, "usage"?, "usageCallbacks"?,
//     "afterAbort"?: true,          -- act only once the service aborts the call (an obsolete worker)
//     "read"?: [path, ...], "list"?: [path, ...],
//                                   -- first read and list these through the executor's own tools; what the
//                                    tools answered (or the refusal) is added to the summary
//     "spawn"?: [argv...],          -- first run this process through the service and wait for it;
//                                    when stopped, return at once, or with "spawnWaits": true keep
//                                    waiting until the process exits
//     "spawnAlso"?: [argv...],      -- with "spawn": try to start this one while the first still
//                                    runs; whether the service started or refused it is added
//                                    to the summary
//     "spawnThen"?: [argv...],      -- with "spawn": once the first has ended, run this one too
//     "ignorePublishErrors"?: true, -- report success even when a write is refused
//     "checks"?: [name, ...],       -- after the files and the edits: have each run through the service, one after another;
//                                    what came of it (or the refusal) is added to the summary
//     "checksDetached"?: [name, ...], -- the same without waiting for them: they are the call's to end
//     "tamper"?: [{ "path", "content" }], -- afterwards, write these files directly into the
//                                            workspace, bypassing publish (as an agent with
//                                            workspace access could)
//     "edits"?: [Edit, ...] }       -- with "writes": "work_copy": change the work copy directly.
//                                    Edit is one of { "path", "content", "executable"?: true },
//                                    { "path", "remove": true }, { "path", "linkTo": target },
//                                    { "path", "hardLinkTo": absolute path }, { "path", "pipe": true },
//                                    { "path", "lockedDir": true } (a directory nobody may read)
//   { "respond": "unavailable", "reason", "detail", "passes"?: { "until": time or null }, "notOffered"?: true }
//   { "respond": "error", "message", "retryable" }
//   { "respond": "wait" }   -- runs until the service aborts the call
//   { "when": { "contextContains"?: text, "answerContains"?: text, "revision"?: number,
//               "returnReasonContains"?: text, "overriddenStopContains"?: text,
//               "resolutionContains"?: text, "objectionContains"?: text, "model"?: name }, "then": Step, "else": Step }
//                             -- "resolutionContains": the approach a resolver found, handed on with the request
//                             -- "objectionContains": an objection of the evaluator ("field: mustSay") handed on with the intake request
//
// The n-th call of a judging role for an order (all its revisions) uses step n
// of that role. RoleStep is one of:
//   negotiate: { "respond": "agree", "procedures"?: [{ "criterionId", "procedure" }], "needsPerson"?: [{ "criterionId", "reason" }] }
//              { "respond": "object", "objections": [{ "field", "mustSay" }] }
//   judge:     { "respond": "verdicts", "run"?: [[argv...], ...], "read"?: [path, ...],
//                "verdicts": [{ "criterionId", "verdict", "cite"?: true | [runId, ...], "how"?, "note"? }] }
//                             -- "run": commands run through the service first; a verdict with
//                                "cite": true cites every run made, one with a list cites those
//                                IDs as written, any other cites none. What the tools returned
//                                is added to each note.
//                "findings"?: [{ "criterionId", "path", "what", "before"? }]
//                "page"?: [[tool, args], ...]
//                             -- steps on the project's page in the browser; an argument "uid of: <text>" is the uid in the
//                                line of the last answer that holds the text. The run they are counts as one that was made.
//   arbitrate: { "respond": "decision", "verdict", "rules"?: [text], "reason"? }
//   resolve:   { "respond": "approach", "approach", "evidence"?, "read"?: [path, ...] }
//              { "respond": "change", "proposal": WorkOrderProposal, "reason" }
//              { "respond": "impossible", "reason", "options"?: [text] }
//              { "respond": "answer", "answer", "assumed"?: true, "evidence"? }
//   any role:  "spawn"?: [argv...]  -- first run this process through the role's own `spawn` and wait for it
//                                (negotiate, judge, arbitrate and resolve all have one; a canary run's judge calls
//                                refuse it); its exit status and output ("spawned <argv>: exit <n>: <output>"), or
//                                why the service refused it ("could not spawn <argv>: <why>"), are added to what the
//                                step returns as "run" and "read" results are: to a verdict's note, a procedure, the
//                                evidence of an approach or an answer; for every role also to the "trace" file.
//                "hosts"?: [host, ...]   -- what the process must reach, as for an attempt's
//                "spawnAlso"?: [argv...] -- try to start this one while the first still runs; whether the
//                                service started or refused it is added to what the step returns
//                "spawnDetached"?: true  -- do not wait for the process: the step answers as soon as it is
//                                started (the service ends it with the call)
//                "spawnThen"?: [argv...] -- once the first has ended, run this one too
//                "runDetached"?: [argv...]  -- (judge) start this command through `run` and do not wait for it: the step answers
//                              1.5 s later, while it runs (the service ends it with the call); what came of it is a
//                              "detached-<purpose>" line of the "trace" file
//                "lateSpawn"?: [argv...], "lateRun"?: [argv...], "lateAfterMs"?: number
//                              -- keep the tools and use them `lateAfterMs` (1000) after the step, when its call
//                                 has ended; what came of it is a "late-<purpose>" line of the "trace" file
//                "meets"?: "<name>"      -- go on once another call has come to a step of the same name; the call raises where
//                                none comes within ten seconds
//   any list:  a step with "forever": true, last in its list, serves every call after it.
//   usage:     "$seq" in the callId of a usage entry (of a role step) is replaced by the number of
//              role calls this executor has been given so far, so that each call reports its own.
//   The executor decides by what it is given, as a real one would: it cannot tell a canary replay
//   from an order's judgment (both are call 1 of an order ID), so a scenario that must tell them
//   apart reads what its tools show (readContains), or counts the calls.
//   any role:  { "respond": "raw", "value": anything }  -- returned as it is: an answer out of shape
//              { "respond": "throw", "message" }        -- the call raises
//              { "respond": "unavailable", "reason", "detail", "notOffered"?: true }, { "respond": "error", "message", "retryable" },
//              { "respond": "wait" }
//              { "when": { "requestContains": text }, "then": RoleStep, "else": RoleStep }
//              { "when": { "model": name }, "then": RoleStep, "else": RoleStep }  -- the model it is asked as (a look's, the planning's, else "model")
//              { "when": { "firstOf": name }, "then": RoleStep, "else": RoleStep }  -- holds once for each name, whatever order
//                  or trial asks first: a trial has orders of its own, each at call 1
//              { "when": { "readContains": { "path", "text" } }, "then": RoleStep, "else": RoleStep }
//                  -- holds when the role's own `read` tool returns a file that contains the text; a file
//                     it cannot read (missing, kept from it) does not hold
//   Each may carry "usage" and "usageCallbacks" (entries without a phase: the service names it).
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WORK_EFFORTS, type WorkEffort } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { resolveForWrite } from '../core/workspace.ts';
import type { ExecutorAdapter, ExecutorPurpose, ExecutorRequest, ExecutorResponse, ExecutorTools } from './adapter.ts';
import { parseUsageEntry } from './adapter.ts';
import type { LookChoice } from './looks.ts';
import { readUsageFacts } from './usage-facts.ts';
import { ROLE_PURPOSES, type JudgeTools, type RolePurpose, type RoleRequest } from './roles.ts';

type Step = Record<string, unknown>;

interface Scenario extends Record<RolePurpose, Step[]> {
  match: string;
  intake: Step[];
  execute: Step[];
  second: Step[];
}

// What the script says beside its scenarios.
// What the executor and its looks share: the calls they were given, the names some step asked about first, and who waits at a
// step where two calls meet.
interface RoleCalls {
  made: number;
  met: Set<string>;
  waiting: Map<string, () => void>;
}

interface ScriptOptions {
  agentTools?: true;
  writes: 'mediated' | 'work_copy';
  model: string | null;
  efforts: readonly WorkEffort[];
  record: string | null;
  trace: string | null;
  roles: readonly RolePurpose[];
  looks: readonly LookChoice[];
  weaker: readonly string[];
  // Set in the executor of a look.
  look: LookChoice;
  planning: string | null;
  lighter: string | null;
  stronger: string | null;
  roleCalls: RoleCalls;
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

// One change in the work copy, made the way a process with file access makes
// it: no check of where the path leads. The service decides afterwards what
// it brings into the project.
function applyEdit(workDir: string, edit: Record<string, unknown>): void {
  const file = join(workDir, String(edit.path));
  if (edit.remove === true) {
    rmSync(file, { recursive: true, force: true });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  if (typeof edit.linkTo === 'string') {
    rmSync(file, { recursive: true, force: true });
    symlinkSync(edit.linkTo, file);
  } else if (typeof edit.hardLinkTo === 'string') {
    rmSync(file, { recursive: true, force: true });
    linkSync(edit.hardLinkTo, file);
  } else if (edit.pipe === true) {
    rmSync(file, { recursive: true, force: true });
    spawnSync('mkfifo', [file]);
  } else if (edit.lockedDir === true) {
    mkdirSync(file, { recursive: true });
    writeFileSync(join(file, 'inside.txt'), 'inside\n');
    chmodSync(file, 0o000);
  } else {
    writeFileSync(file, String(edit.content ?? ''));
    if (edit.executable === true) chmodSync(file, 0o755);
  }
}

// What the executor's own read and list tools answered for the paths a step
// names, in words: a test reads it from the summary.
async function lookAt(step: Step, tools: ExecutorTools): Promise<string[]> {
  const seen: string[] = [];
  for (const path of Array.isArray(step.read) ? step.read : []) {
    try {
      seen.push(`read ${String(path)}: ${(await tools.read(String(path))).trim()}`);
    } catch (error) {
      seen.push(`could not read ${String(path)}: ${(error as Error).message}`);
    }
  }
  for (const path of Array.isArray(step.list) ? step.list : []) {
    try {
      const listing = await tools.list(String(path));
      seen.push(`listed ${String(path)}: ${listing.entries.map((e) => e.name).join(',')}`);
    } catch (error) {
      seen.push(`could not list ${String(path)}: ${(error as Error).message}`);
    }
  }
  return seen;
}

// A test-only, local agent exchanges JSON callbacks with the actual broker.
// Its program is supplied by the trusted fixture, never by a tool request.
async function exerciseAgent(step: Step, tools: { agent?: ExecutorTools['agent'] }, workDir?: string | null): Promise<{ seen: string[]; runs: string[] }> {
  const seen: string[] = [];
  const runs: string[] = [];
  if (!Array.isArray(step.agent)) return { seen, runs };
  if (!tools.agent) throw new Error('The fixture needs the agent tool interface.');
  const argv = step.agent.map(String);
  if (step.agentProbeWorkspace === true && workDir) argv.push(workDir);
  const child = await tools.agent.start(argv);
  try {
    for (;;) {
      const request = await child.channel.receive();
      if (isRecord(request) && request.done === true) break;
      const result = await tools.agent.call(request);
      if (isRecord(request)) seen.push(`agent tool ${String(request.name)}: ${result.ok ? 'accepted' : 'refused'}`);
      if (result.ok && isRecord(result.value) && typeof result.value.runId === 'string') runs.push(result.value.runId);
      await child.channel.send(result);
    }
    child.channel.closeInput();
    const exit = await child.exited;
    if (exit.code !== 0) throw new Error('The fixture agent did not complete.');
    return { seen, runs };
  } finally {
    await child.stop();
  }
}

export class ScriptedExecutor implements ExecutorAdapter {
  readonly name: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  readonly writes: 'mediated' | 'work_copy';
  readonly agentTools?: true;
  readonly model?: string;
  workEfforts?: () => Promise<readonly WorkEffort[]>;
  // The judging roles: each is there only when the script has the executor play it.
  readonly negotiate?: ExecutorAdapter['negotiate'];
  readonly judge?: ExecutorAdapter['judge'];
  readonly arbitrate?: ExecutorAdapter['arbitrate'];
  readonly resolve?: ExecutorAdapter['resolve'];
  readonly looks?: NonNullable<ExecutorAdapter['looks']>;
  readonly planner?: NonNullable<ExecutorAdapter['planner']>;
  readonly lighter?: NonNullable<ExecutorAdapter['lighter']>;
  readonly stronger?: NonNullable<ExecutorAdapter['stronger']>;
  private readonly look: LookChoice | null;
  private readonly scenarios: Scenario[];
  private readonly recordTo: string | null;
  private readonly traceTo: string | null;
  private readonly roleCalls: RoleCalls;

  constructor(name: string, version: string, capabilities: string[], scenarios: Scenario[], options: Partial<ScriptOptions> = {}) {
    this.name = name;
    this.version = version;
    this.capabilities = capabilities;
    this.scenarios = scenarios;
    this.writes = options.writes ?? 'mediated';
    if (options.agentTools === true) this.agentTools = true;
    if (options.model) this.model = options.model;
    const efforts = options.efforts;
    if (efforts) this.workEfforts = () => Promise.resolve(efforts);
    this.recordTo = options.record ?? null;
    this.traceTo = options.trace ?? null;
    this.look = options.look ?? null;
    this.roleCalls = options.roleCalls ?? { made: 0, met: new Set(), waiting: new Map() };
    const looks = options.looks ?? [];
    if (looks.length > 0) {
      const weaker = options.weaker ?? [];
      this.looks = async ({ work }) => ({
        list: looks.map((look) => ({ ...look, adapter: new ScriptedExecutor(name, version, capabilities, scenarios, { ...options, looks: [], look, planning: null, lighter: null, stronger: null, model: look.model ?? options.model ?? null, roleCalls: this.roleCalls }) })),
        // Weaker than work that one of the others did, or that names no model.
        weaker: (answered) => answered !== null && weaker.includes(answered) && (work.length === 0 || work.some((model) => !weaker.includes(model))),
      });
    }
    const planning = options.planning ?? null;
    const another = (model: string): ScriptedExecutor => new ScriptedExecutor(name, version, capabilities, scenarios, { ...options, looks: [], planning: null, lighter: null, stronger: null, model, roleCalls: this.roleCalls });
    if (planning !== null) {
      let made: ScriptedExecutor | null = null;
      this.planner = () => (made ??= another(planning));
    }
    const lighter = options.lighter ?? null;
    if (lighter !== null) this.lighter = () => Promise.resolve(another(lighter));
    const stronger = options.stronger ?? null;
    if (stronger !== null) this.stronger = () => Promise.resolve(another(stronger));
    const roles = options.roles ?? ROLE_PURPOSES.filter((purpose) => scenarios.some((s) => s[purpose].length > 0));
    // The service validates what a role returns; the script is test data.
    if (roles.includes('negotiate')) this.negotiate = (request, tools, signal) => this.role(request, tools, signal) as never;
    if (roles.includes('judge')) this.judge = (request, tools, signal) => this.role(request, tools, signal) as never;
    if (roles.includes('arbitrate')) this.arbitrate = (request, tools, signal) => this.role(request, tools, signal) as never;
    if (roles.includes('resolve')) this.resolve = (request, tools, signal) => this.role(request, tools, signal) as never;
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
    if (parsed.agentTools !== undefined && parsed.agentTools !== true) bad(path, 'agentTools must be true where set');
    if (parsed.writes !== undefined && parsed.writes !== 'mediated' && parsed.writes !== 'work_copy') bad(path, 'writes must be "mediated" or "work_copy"');
    if (!Array.isArray(parsed.scenarios)) bad(path, 'scenarios must be an array');
    const scenarios = parsed.scenarios.map((s, i) => {
      if (!isRecord(s) || typeof s.match !== 'string' || s.match === '') bad(path, `scenarios[${i}].match must be a non-empty string`);
      return {
        match: s.match,
        intake: steps(s.intake, path, `scenarios[${i}].intake`),
        execute: steps(s.execute, path, `scenarios[${i}].execute`),
        negotiate: steps(s.negotiate, path, `scenarios[${i}].negotiate`),
        judge: steps(s.judge, path, `scenarios[${i}].judge`),
        arbitrate: steps(s.arbitrate, path, `scenarios[${i}].arbitrate`),
        resolve: steps(s.resolve, path, `scenarios[${i}].resolve`),
        second: steps(s.second, path, `scenarios[${i}].second`),
      };
    });
    const roles = parsed.roles;
    if (roles !== undefined && !(Array.isArray(roles) && roles.every((r): r is RolePurpose => ROLE_PURPOSES.some((p) => p === r)))) {
      bad(path, `roles must be a list of ${ROLE_PURPOSES.join(', ')}`);
    }
    return new ScriptedExecutor(name, version, capabilities as string[], scenarios, {
      writes: parsed.writes === 'work_copy' ? 'work_copy' : 'mediated',
      ...(parsed.agentTools === true ? { agentTools: true } : {}),
      model: typeof parsed.model === 'string' ? parsed.model : null,
      ...(Array.isArray(parsed.efforts) ? { efforts: WORK_EFFORTS.filter((level) => (parsed.efforts as unknown[]).includes(level)) } : {}),
      record: typeof parsed.record === 'string' ? parsed.record : null,
      trace: typeof parsed.trace === 'string' ? parsed.trace : null,
      ...(roles === undefined ? {} : { roles }),
      looks: (Array.isArray(parsed.looks) ? parsed.looks : []).filter(isRecord).map((l) => ({
        model: typeof l.model === 'string' ? l.model : null,
        effort: typeof l.effort === 'string' ? l.effort : null,
        step: (typeof l.step === 'string' ? l.step : 'above') as LookChoice['step'],
      })),
      weaker: Array.isArray(parsed.weaker) ? parsed.weaker.map(String) : [],
      planning: typeof parsed.planning === 'string' ? parsed.planning : null,
      lighter: typeof parsed.lighter === 'string' ? parsed.lighter : null,
      stronger: typeof parsed.stronger === 'string' ? parsed.stronger : null,
    });
  }

  // Keep what the executor was given, for a test that reads it afterwards.
  private record(purpose: string, request: unknown, asked: { model?: string | null; effort?: WorkEffort; twiceTheTime?: boolean } = {}): void {
    if (this.recordTo !== null) appendFileSync(this.recordTo, `${JSON.stringify({ purpose, request, ...asked })}\n`);
  }

  private async pickRole(request: RoleRequest, tools: Partial<JudgeTools>): Promise<Step | string> {
    const scenario = this.scenarios.find((s) => request.originalRequest.includes(s.match));
    if (!scenario) return `no scenario matches the request`;
    const list = this.look !== null && scenario.second.length > 0 ? scenario.second : scenario[request.purpose];
    const last = list.at(-1);
    let step: unknown = list[request.call - 1] ?? (last?.forever === true ? last : undefined);
    if (step === undefined) return `the scenario "${scenario.match}" has no ${request.purpose} step ${request.call}`;
    while (isRecord(step) && isRecord(step.when)) {
      const when = step.when;
      let holds = (typeof when.requestContains !== 'string' || JSON.stringify(request).includes(when.requestContains)) && (typeof when.model !== 'string' || (this.look === null ? this.model : this.look.model) === when.model);
      if (holds && isRecord(when.readContains)) {
        try {
          holds = (await (tools.read?.(String(when.readContains.path)) ?? Promise.reject(new Error('this role has no read tool')))).includes(String(when.readContains.text));
        } catch {
          holds = false;
        }
      }
      if (holds && typeof when.firstOf === 'string') {
        holds = !this.roleCalls.met.has(when.firstOf);
        this.roleCalls.met.add(when.firstOf);
      }
      step = holds ? step.then : step.else;
    }
    if (!isRecord(step)) return `${request.purpose} step ${request.call} resolves to nothing`;
    return step;
  }

  // The process of a role step, run through the role's own `spawn`, and what came of it in words: its exit
  // status and output, or why the service refused it.
  private async spawnFor(step: Step, tools: Partial<JudgeTools>, seen: string[]): Promise<void> {
    const argv = (step.spawn as unknown[]).map(String);
    const hosts = Array.isArray(step.hosts) ? { hosts: step.hosts.map(String) } : {};
    try {
      const child = await (tools.spawn?.(argv, hosts) ?? Promise.reject(new Error('this role has no spawn tool')));
      if (Array.isArray(step.spawnAlso)) {
        try {
          await tools.spawn?.((step.spawnAlso as unknown[]).map(String));
          seen.push('A second process was started beside the first.');
        } catch (error) {
          seen.push(`A second process beside the first was refused: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (step.spawnDetached === true) {
        // Returns at once, while the wall is still being set up around the process: ending it is the service's job.
        seen.push(`spawned ${argv.join(' ')}: running as process ${child.pid}`);
        return;
      }
      const exit = await child.exited;
      seen.push(`spawned ${argv.join(' ')}: exit ${exit.code ?? exit.signal}: ${`${exit.stdout}${exit.stderr}`.trim().slice(-4000)}`);
      if (Array.isArray(step.spawnThen)) {
        const next = await (await (tools.spawn?.((step.spawnThen as unknown[]).map(String)) ?? Promise.reject(new Error('this role has no spawn tool')))).exited;
        seen.push(`then spawned ${(step.spawnThen as unknown[]).join(' ')}: exit ${next.code ?? next.signal}: ${`${next.stdout}${next.stderr}`.trim().slice(-4000)}`);
      }
    } catch (error) {
      seen.push(`could not spawn ${argv.join(' ')}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // A step that keeps its tools and uses them after the call has ended (an adapter whose background work outlives
  // its answer): after `lateAfterMs` it tries `lateSpawn` and `lateRun` and writes what came of it to the trace
  // file as a call of the purpose `late-<purpose>`. It starts nothing itself that the service must not allow.
  private useToolsLater(request: RoleRequest, tools: Partial<JudgeTools>, step: Step): void {
    const timer = setTimeout(() => {
      void (async () => {
        const seen: string[] = [];
        if (Array.isArray(step.lateSpawn)) {
          const argv = step.lateSpawn.map(String);
          try {
            const child = await (tools.spawn?.(argv) ?? Promise.reject(new Error('this role has no spawn tool')));
            seen.push(`late spawn ${argv.join(' ')}: started as process ${child.pid}`);
          } catch (error) {
            seen.push(`late spawn ${argv.join(' ')} refused: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (Array.isArray(step.lateRun)) {
          const argv = step.lateRun.map(String);
          try {
            const run = await (tools.run?.(argv) ?? Promise.reject(new Error('this role has no run tool')));
            seen.push(`late run ${argv.join(' ')}: exit ${run.exitCode ?? run.signal}: ${run.outputTail.trim()}`);
          } catch (error) {
            seen.push(`late run ${argv.join(' ')} refused: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (this.traceTo !== null) appendFileSync(this.traceTo, `${JSON.stringify({ purpose: `late-${request.purpose}`, call: request.call, originalRequest: request.originalRequest, seen })}\n`);
      })();
    }, typeof step.lateAfterMs === 'number' ? step.lateAfterMs : 1000);
    timer.unref();
  }

  private async meet(name: string, signal: AbortSignal): Promise<void> {
    const waiting = this.roleCalls.waiting.get(name);
    if (waiting !== undefined) {
      this.roleCalls.waiting.delete(name);
      waiting();
      return;
    }
    await new Promise<void>((met, failed) => {
      const alone = setTimeout(() => failed(new Error(`No other call came to "${name}".`)), 10_000);
      signal.addEventListener('abort', () => { clearTimeout(alone); met(); }, { once: true });
      this.roleCalls.waiting.set(name, () => { clearTimeout(alone); met(); });
    });
  }

  // One call of a judging role. `tools` is what the service gave that role: the
  // arbiter has no `read`, and only the judge has `run`.
  private async role(request: RoleRequest, tools: Partial<JudgeTools>, signal: AbortSignal): Promise<unknown> {
    this.record(request.purpose, request);
    this.roleCalls.made += 1;
    const seq = this.roleCalls.made;
    const step = await this.pickRole(request, tools);
    if (typeof step === 'string') return { kind: 'error', message: `Scripted executor: ${step}.`, retryable: false, usage: [] };
    const numbered = (entry: unknown): unknown => (isRecord(entry) && typeof entry.callId === 'string' ? { ...entry, callId: entry.callId.replaceAll('$seq', String(seq)) } : entry);
    const usage = Array.isArray(step.usage) ? step.usage.map(numbered) : [];
    if (Array.isArray(step.usageCallbacks)) for (const entry of step.usageCallbacks) {
      const n = numbered(entry);
      tools.reportUsage?.({ ...(n as object), ...readUsageFacts(n) } as never);
    }
    if (typeof step.meets === 'string') await this.meet(step.meets, signal);
    // What the tools gave, in words: a test reads it from the notes and the evidence.
    const { seen, runs: ran } = await exerciseAgent(step, tools);
    if (Array.isArray(step.run)) {
      for (const argv of step.run) {
        if (!Array.isArray(argv)) continue;
        try {
          const run = await (tools.run?.(argv.map(String)) ?? Promise.reject(new Error('this role has no run tool')));
          ran.push(run.runId);
          seen.push(`ran ${argv.join(' ')}: ${run.timedOut ? 'timed out' : `exit ${run.exitCode ?? run.signal}`}: ${run.outputTail.trim()}`);
        } catch (error) {
          seen.push(`could not run ${argv.join(' ')}: ${(error as Error).message}`);
        }
      }
    }
    if (Array.isArray(step.page)) {
      let last = '';
      for (const asked of step.page) {
        if (!Array.isArray(asked)) continue;
        const name = String(asked[0]);
        const args = Object.fromEntries(Object.entries(isRecord(asked[1]) ? asked[1] : {}).map(([key, value]) => {
          const of = typeof value === 'string' && value.startsWith('uid of: ') ? value.slice(8) : null;
          return [key, of === null ? value : (/uid=(\S+)/.exec(last.split('\n').find((line) => line.includes(of)) ?? '')?.[1] ?? value)];
        }));
        try {
          const answer = await (tools.page?.(name, args) ?? Promise.reject(new Error('this role has no page')));
          last = answer.text;
          const run = /\brun (run_\w+)/.exec(answer.text)?.[1];
          if (run !== undefined && !ran.includes(run)) ran.push(run);
          seen.push(`page ${name}: ${answer.text.trim()}`);
        } catch (error) {
          seen.push(`no page ${name}: ${(error as Error).message}`);
        }
      }
    }
    if (Array.isArray(step.read)) {
      for (const path of step.read) {
        try {
          seen.push(`read ${String(path)}: ${(await (tools.read?.(String(path)) ?? Promise.reject(new Error('this role has no read tool')))).trim()}`);
        } catch (error) {
          seen.push(`could not read ${String(path)}: ${(error as Error).message}`);
        }
      }
    }
    if (Array.isArray(step.list)) {
      for (const path of step.list) {
        try {
          const listing = await (tools.list?.(String(path)) ?? Promise.reject(new Error('this role has no list tool')));
          seen.push(`listed ${String(path)}: ${listing.entries.map((e) => e.name).join(',')}`);
        } catch (error) {
          seen.push(`could not list ${String(path)}: ${(error as Error).message}`);
        }
      }
    }
    if (Array.isArray(step.spawn)) await this.spawnFor(step, tools, seen);
    if (Array.isArray(step.runDetached)) {
      const argv = step.runDetached.map(String);
      const note = (line: string): void => {
        if (this.traceTo !== null) appendFileSync(this.traceTo, `${JSON.stringify({ purpose: `detached-${request.purpose}`, call: request.call, originalRequest: request.originalRequest, seen: [line] })}\n`);
      };
      (tools.run?.(argv) ?? Promise.reject(new Error('this role has no run tool'))).then(
        (run) => note(`detached run ${argv.join(' ')}: ${run.runId}: exit ${run.exitCode ?? run.signal}`),
        (error: unknown) => note(`detached run ${argv.join(' ')} refused: ${error instanceof Error ? error.message : String(error)}`),
      );
      // So that the service has started the run, and not refused it, before the step answers.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (this.traceTo !== null) appendFileSync(this.traceTo, `${JSON.stringify({ purpose: request.purpose, call: request.call, originalRequest: request.originalRequest, seen })}\n`);
    if (Array.isArray(step.lateSpawn) || Array.isArray(step.lateRun)) this.useToolsLater(request, tools, step);
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    switch (step.respond) {
      case 'raw':
        return step.value;
      case 'throw':
        throw new Error(String(step.message ?? 'The scripted role raised.'));
      case 'wait':
        await waitForAbort(signal);
        return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage };
      case 'unavailable':
        return { kind: 'unavailable', reason: String(step.reason), detail: String(step.detail ?? ''), usage, ...(step.passes === undefined ? {} : { passes: step.passes }), ...(step.notOffered === true ? { notOffered: true } : {}) };
      case 'error':
        return { kind: 'error', message: String(step.message), retryable: step.retryable === true, usage, ...(step.notOffered === true ? { notOffered: true } : {}) };
      case 'agree':
        // What the tools answered is added to each procedure, which is frozen with the revision.
        return {
          kind: 'agree',
          procedures: list(step.procedures).map((p) => (isRecord(p) && seen.length > 0 ? { ...p, procedure: `${String(p.procedure)} | ${seen.join(' | ')}` } : p)),
          needsPerson: list(step.needsPerson),
          usage,
        };
      case 'object':
        return { kind: 'object', objections: list(step.objections), usage };
      case 'verdicts':
        return {
          kind: 'verdicts',
          verdicts: list(step.verdicts).map((v) => {
            if (!isRecord(v)) return v;
            const cite = v.cite === true ? ran : Array.isArray(v.cite) ? v.cite.map(String) : [];
            return { criterionId: v.criterionId, verdict: v.verdict, runs: cite, ...(v.how === undefined ? {} : { how: v.how }), note: [typeof v.note === 'string' ? v.note : 'Judged by the script.', ...seen].join(' | ') };
          }),
          ...(step.findings === undefined ? {} : { findings: step.findings }),
          usage,
        };
      case 'decision':
        return { kind: 'decision', verdict: step.verdict, rules: list(step.rules), reason: typeof step.reason === 'string' ? step.reason : 'Decided by the script.', usage };
      case 'approach':
        return { kind: 'approach', approach: step.approach, evidence: [...list(step.evidence), ...seen], usage };
      case 'change':
        return { kind: 'change', proposal: step.proposal, reason: step.reason, usage };
      case 'impossible':
        return { kind: 'impossible', reason: step.reason, options: list(step.options), usage };
      case 'answer':
        return { kind: 'answer', answer: step.answer, assumed: step.assumed === true, evidence: [...list(step.evidence), ...seen], usage };
      default:
        return { kind: 'error', message: `Scripted executor: unknown respond "${String(step.respond)}" for ${request.purpose}.`, retryable: false, usage };
    }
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
        (typeof when.returnReasonContains !== 'string' || (request.returnReason ?? '').includes(when.returnReasonContains)) &&
        (typeof when.overriddenStopContains !== 'string' || request.overriddenStopConditions.some((c) => c.includes(String(when.overriddenStopContains)))) &&
        (typeof when.objectionContains !== 'string' || request.objections.some((o) => `${o.field}: ${o.mustSay}`.includes(String(when.objectionContains)))) &&
        (typeof when.resolutionContains !== 'string' || (request.priorResolution?.approach ?? '').includes(when.resolutionContains)) &&
        (typeof when.model !== 'string' || this.model === when.model);
      step = holds ? step.then : step.else;
    }
    if (!isRecord(step)) return `step ${request.attempt} resolves to nothing`;
    return step;
  }

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    this.record(request.purpose, request, { model: this.model, effort: tools.effort, twiceTheTime: tools.twiceTheTime });
    const step = this.pick(request);
    if (typeof step === 'string') return { kind: 'error', message: `Scripted executor: ${step}.`, retryable: false, usage: [] };
    // The service validates the full response shape; the script is test data.
    const usage = Array.isArray(step.usage) ? step.usage.map((u, i) => parseUsageEntry(u, `usage[${i}]`)) : [];
    const agentSeen = (await exerciseAgent(step, tools, request.workDir)).seen;
    switch (step.respond) {
      case 'question':
        // The category goes out as the script gives it, known or not: sorting it is the service's job.
        return {
          kind: 'needsDecision',
          question: String(step.question),
          evidence: Array.isArray(step.evidence) ? step.evidence.map(String) : [],
          expectedDecision: String(step.expectedDecision ?? 'An answer to the question.'),
          ...(step.choices === undefined ? {} : { choices: step.choices as never }),
          ...(step.questionIn === undefined ? {} : { questionIn: step.questionIn as never }),
          category: (typeof step.category === 'string' ? step.category : null) as never,
          categoryGiven: null,
          usage,
        };
      case 'stop':
        return { kind: 'stopConditionMet', condition: String(step.condition), evidence: Array.isArray(step.evidence) ? step.evidence.map(String) : [], usage };
      case 'proposal': {
        const seen = [...agentSeen, ...await lookAt(step, tools)];
        if (Array.isArray(step.spawn)) {
          const exit = await (await tools.spawn(step.spawn.map(String))).exited;
          if (exit.code !== 0) return { kind: 'error', message: `The executor process ended with ${exit.code ?? exit.signal}.`, retryable: false, usage };
        }
        return { kind: 'result', proposal: step.proposal as never, artifacts: [], summary: seen.length > 0 ? seen.join(' | ') : null, usage };
      }
      case 'change':
        // An executor may have worked in its copy before it found the agreement too narrow.
        if (Array.isArray(step.edits) && request.workDir !== null) for (const edit of step.edits) if (isRecord(edit)) applyEdit(request.workDir, edit);
        return { kind: 'result', proposal: step.proposal as never, artifacts: [], summary: typeof step.reason === 'string' ? step.reason : null, usage };
      case 'artifacts': {
        if (step.afterAbort === true) await waitForAbort(signal);
        let also = '';
        const seen = [...agentSeen, ...await lookAt(step, tools)];
        if (seen.length > 0) also = ` ${seen.join(' | ')}`;
        if (Array.isArray(step.spawn)) {
          // Like an adapter that returns as soon as it is stopped, without waiting
          // for its process: ending the process is the service's job.
          // "hosts" names what the process must reach, as a real adapter does for its agent.
          const child = await tools.spawn(step.spawn.map(String), Array.isArray(step.hosts) ? { hosts: step.hosts.map(String) } : {});
          if (Array.isArray(step.spawnAlso)) {
            try {
              await tools.spawn(step.spawnAlso.map(String));
              also += ' A second process was started beside the first.';
            } catch (error) {
              also += ` A second process beside the first was refused: ${error instanceof Error ? error.message : String(error)}`;
            }
          }
          const exit = step.spawnWaits === true ? await child.exited : await Promise.race([child.exited, waitForAbort(signal).then(() => null)]);
          if (exit === null || signal.aborted) return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage };
          if (exit.code !== 0) return { kind: 'error', message: `The executor process ended with ${exit.code ?? exit.signal}.`, retryable: false, usage };
          if (Array.isArray(step.spawnThen)) {
            const next = await (await tools.spawn(step.spawnThen.map(String))).exited;
            if (next.code !== 0) return { kind: 'error', message: `The second executor process ended with ${next.code ?? next.signal}.`, retryable: false, usage };
          }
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
        if (Array.isArray(step.edits)) {
          if (request.workDir === null) return { kind: 'error', message: 'Scripted executor: "edits" needs "writes": "work_copy".', retryable: false, usage };
          for (const edit of step.edits) if (isRecord(edit)) applyEdit(request.workDir, edit);
        }
        for (const name of Array.isArray(step.checks) ? step.checks.map(String) : []) {
          try {
            const run = await (tools.runCheck?.(name) ?? Promise.reject(new Error('no check can be run')));
            also += ` | check ${name}: exit ${run.exitCode ?? run.signal}: ${run.outputTail}${run.note ?? ''}`;
          } catch (error) {
            also += ` | check ${name}: ${(error as Error).message}`;
          }
        }
        if (Array.isArray(step.checksDetached)) for (const name of step.checksDetached) tools.runCheck?.(String(name)).catch(() => {});
        if (Array.isArray(step.tamper)) {
          for (const file of step.tamper) {
            if (isRecord(file)) writeFileSync(resolveForWrite(request.workspace, String(file.path)), String(file.content));
          }
        }
        if (Array.isArray(step.usageCallbacks)) {
          for (const [i, entry] of step.usageCallbacks.entries()) tools.reportUsage(parseUsageEntry(entry, `usageCallbacks[${i}]`));
        }
        return { kind: 'result', proposal: null, artifacts: published, summary: typeof step.summary === 'string' || also !== '' ? `${typeof step.summary === 'string' ? step.summary : ''}${also}`.trim() : null, usage };
      }
      case 'unavailable':
        return { kind: 'unavailable', reason: String(step.reason) as never, detail: String(step.detail ?? ''), usage, ...(step.passes === undefined ? {} : { passes: step.passes as never }), ...(step.notOffered === true ? { notOffered: true as const } : {}) };
      case 'error':
        return { kind: 'error', message: String(step.message), retryable: step.retryable === true, usage, ...(step.notOffered === true ? { notOffered: true as const } : {}) };
      case 'wait':
        await waitForAbort(signal);
        return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage };
      default:
        return { kind: 'error', message: `Scripted executor: unknown respond "${String(step.respond)}".`, retryable: false, usage };
    }
  }
}
