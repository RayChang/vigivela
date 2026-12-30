// The provider-independent, call-scoped tool catalog and callback dispatcher.
// The service supplies the view and the authority; a transport has only an
// empty directory and this interface, never the ordinary control socket.
import { digestOf } from '../core/workspace.ts';
import { VIEW_MAX_FILE_BYTES, ViewRefusal, type ViewListing } from '../engine/projectview.ts';
import type { CallRecorder, ExecutorChild, RunnableChecks, SpawnOptions } from './adapter.ts';
import { RUN_CHECK, RUN_CHECK_DESCRIPTION, runCheckSchema } from './brief.ts';
import { PAGE_TOOLS, type UsePage } from './page-tools.ts';
import { MAX_LINE_BYTES, type DuplexChannel } from './process.ts';
import type { RoleRun } from './roles.ts';

export interface AgentChild extends ExecutorChild {
  channel: DuplexChannel;
}

export type AgentSpawnOptions = Omit<SpawnOptions, 'stdin' | 'onLine' | 'duplex'>;
export interface AgentFunction {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
// `picture`: goes to the agent beside the value, as a picture.
export type AgentToolResult = { ok: true; value: unknown; picture?: { data: string; type: string } } | { ok: false; error: string };

export interface AgentTools {
  functions: readonly AgentFunction[];
  start(argv: readonly string[], options?: AgentSpawnOptions): Promise<AgentChild>;
  call(request: unknown): Promise<AgentToolResult>;
}

export interface AgentActions {
  read?: (path: string) => Promise<string>;
  list?: (path: string) => Promise<ViewListing>;
  replace?: (path: string, content: string, expected: string | null, actionId: string) => string;
  run?: (criterion: string, argv: readonly string[]) => Promise<RoleRun>;
  // The worker's: one of the project's checks, by its name. Never beside `run`, which has the same name for the evaluator.
  check?: { runnable: RunnableChecks; run: (name: string) => Promise<RoleRun> };
  // The evaluator's: the steps on the project's page, each a tool of its own.
  page?: UsePage;
}

const pathSchema = { type: 'string' };
function definition(name: string, description: string, properties: Record<string, unknown>): AgentFunction {
  return { name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } };
}

const MAX_ACTIONS = 256;
class ToolRefusal extends Error {}
// What an action gives where a picture belongs to its value.
class WithPicture {
  readonly value: unknown;
  readonly picture: { data: string; type: string };
  constructor(value: unknown, picture: { data: string; type: string }) {
    this.value = value;
    this.picture = picture;
  }
}
const refused = (error: string): AgentToolResult => ({ ok: false, error });
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function argumentsOf(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== fields.length || fields.some(field => !Object.hasOwn(value, field))) throw new ToolRefusal('Invalid tool arguments.');
  return value;
}

function filePath(value: unknown, root = false): string {
  if (typeof value !== 'string' || value.length > 4096 || value.includes('\0') || value.includes('\\') || Buffer.from(value).toString('utf8') !== value || value.startsWith('/') || value.split('/').some(part => part === '..')) throw new ToolRefusal('Give a project-relative path without traversal.');
  if (!root && (value === '' || value === '.')) throw new ToolRefusal('Give a file path.');
  return value;
}

function makeActions(actions: AgentActions): Map<string, { definition: AgentFunction; run(input: unknown, id: string): Promise<unknown> }> {
  const tools = new Map<string, { definition: AgentFunction; run(input: unknown, id: string): Promise<unknown> }>();
  const add = (fn: AgentFunction, run: (input: unknown, id: string) => Promise<unknown>): void => { tools.set(fn.name, { definition: fn, run }); };
  const { read, list, replace, run, check, page } = actions;
  if (read) add(definition('read_file', 'Read a text file in the permitted view and get its text digest.', { path: pathSchema }), async input => {
    const path = filePath(argumentsOf(input, ['path']).path);
    const content = await read(path);
    return { content, digest: digestOf(content) };
  });
  if (list) add(definition('list_directory', 'List a directory in the permitted view.', { path: pathSchema }), async input => list(filePath(argumentsOf(input, ['path']).path, true)));
  if (replace) add(definition('replace_file', 'Replace a text file in the work copy. Use the previous text digest or null for a new file.', { path: pathSchema, content: { type: 'string' }, expectedDigest: { type: ['string', 'null'] } }), async (input, id) => {
    const args = argumentsOf(input, ['path', 'content', 'expectedDigest']);
    if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > VIEW_MAX_FILE_BYTES ||
        (args.expectedDigest !== null && (typeof args.expectedDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(args.expectedDigest)))) throw new ToolRefusal('Invalid replacement or expected digest.');
    return { digest: replace(filePath(args.path), args.content, args.expectedDigest, id) };
  });
  if (run) add(definition('run_check', 'Run an authorized evaluator command for a criterion.', { criterionId: { type: 'string' }, argv: { type: 'array', items: { type: 'string' } } }), async input => {
    const args = argumentsOf(input, ['criterionId', 'argv']);
    if (typeof args.criterionId !== 'string' || !Array.isArray(args.argv) || args.argv.length === 0 || args.argv.length > 128 ||
        !args.argv.every(arg => typeof arg === 'string' && !arg.includes('\0') && Buffer.byteLength(arg) <= 4096) || args.argv[0] === '') throw new ToolRefusal('Invalid check command.');
    return run(args.criterionId, args.argv);
  });
  if (check) add({ name: RUN_CHECK, description: RUN_CHECK_DESCRIPTION, inputSchema: runCheckSchema(check.runnable) }, async input => {
    const { name } = argumentsOf(input, ['name']);
    if (typeof name !== 'string') throw new ToolRefusal('Give the name of a check.');
    // Why a check was not run is said in words for the agent.
    try { return await check.run(name); }
    catch (error) { throw new ToolRefusal((error as Error).message); }
  });
  if (page) for (const tool of PAGE_TOOLS) add({ ...tool, inputSchema: { ...tool.inputSchema } }, async input => {
    const answer = await page(tool.name, object(input) ? input : {});
    if (answer.failed) throw new ToolRefusal(answer.text);
    return answer.picture === null ? answer.text : new WithPicture(answer.text, answer.picture);
  });
  return tools;
}

// Duplicate callbacks reuse the original result. A different payload with the
// same identifier cannot perform a second effect. The tail also serializes
// edits to the copy. The call's authority is checked again at dispatch time.
export class AgentBroker implements AgentTools {
  readonly functions: readonly AgentFunction[];
  private readonly actions;
  private readonly seen = new Map<string, { digest: string; result: Promise<AgentToolResult> }>();
  private tail: Promise<unknown> = Promise.resolve();
  private pendingBytes = 0;
  private closed = false;
  private starting: Promise<AgentChild> | null = null;
  private started = false;
  private transportEnded = false;

  private readonly live: () => void;
  private readonly launch: (argv: readonly string[], options?: AgentSpawnOptions) => Promise<AgentChild>;
  private readonly record: Pick<CallRecorder, 'step'> | undefined;

  // `record` is told each callback as a tool call of the call's way, and of its result only the size and whether it
  // failed (the audit trail, slice 3). The broker itself keeps its calls in memory only.
  constructor(actions: AgentActions, live: () => void, launch: (argv: readonly string[], options?: AgentSpawnOptions) => Promise<AgentChild>, record?: Pick<CallRecorder, 'step'>) {
    this.live = live;
    this.launch = launch;
    this.record = record;
    this.actions = makeActions(actions);
    this.functions = [...this.actions.values()].map(action => action.definition);
  }

  private checkLive(): void {
    if (this.closed) throw new ToolRefusal('The agent call has ended.');
    this.live();
  }

  async start(argv: readonly string[], options?: AgentSpawnOptions): Promise<AgentChild> {
    this.checkLive();
    if (this.starting || this.started) throw new ToolRefusal('The call already has an agent transport.');
    const started = this.launch(argv, options).then(async child => {
      this.started = true;
      void child.exited.then(() => { this.transportEnded = true; });
      try { this.checkLive(); }
      catch (error) { await child.stop(); throw error; }
      return child;
    });
    this.starting = started;
    try { return await started; }
    finally { this.starting = null; }
  }

  async call(raw: unknown): Promise<AgentToolResult> {
    if (this.record === undefined) return this.dispatch(raw);
    const given = object(raw) ? raw : {};
    const id = typeof given.id === 'string' ? given.id : '';
    this.record.step({ kind: 'tool_call', id, name: typeof given.name === 'string' ? given.name : '', input: JSON.stringify(object(raw) ? given.arguments ?? null : raw ?? null) ?? 'null' });
    const result = await this.dispatch(raw);
    const told = result.ok ? JSON.stringify(result.value ?? null) ?? 'null' : result.error;
    this.record.step({ kind: 'tool_result', id, bytes: Buffer.byteLength(told), failed: !result.ok });
    return result;
  }

  private async dispatch(raw: unknown): Promise<AgentToolResult> {
    try {
      this.checkLive();
      if (!this.started || this.transportEnded) throw new ToolRefusal('The agent transport is not active.');
      const request = argumentsOf(raw, ['id', 'name', 'arguments']);
      if (typeof request.id !== 'string' || request.id.length === 0 || request.id.length > 256 || typeof request.name !== 'string') throw new ToolRefusal('Invalid tool callback identity.');
      const id = request.id;
      const action = this.actions.get(request.name);
      if (!action) throw new ToolRefusal('The call does not permit that tool.');
      const input = JSON.stringify(request.arguments);
      if (input === undefined || Buffer.byteLength(input) > MAX_LINE_BYTES) throw new ToolRefusal('Tool arguments exceed the size limit or are invalid.');
      const digest = digestOf(JSON.stringify([request.name, input]));
      const prior = this.seen.get(id);
      if (prior) return prior.digest === digest ? prior.result : refused('That tool call identifier has already been used with different arguments.');
      if (this.seen.size >= MAX_ACTIONS) throw new ToolRefusal('The call has reached its tool action limit.');
      // Copy the JSON inputs before putting them on the queue.
      const bytes = Buffer.byteLength(input);
      if (this.pendingBytes + bytes > MAX_LINE_BYTES) throw new ToolRefusal('The call has too much queued tool input.');
      this.pendingBytes += bytes;
      const value: unknown = JSON.parse(input);
      const result = this.tail.then(async (): Promise<AgentToolResult> => {
        try {
          this.checkLive();
          if (this.transportEnded) throw new ToolRefusal('The agent transport has ended.');
          const given = await action.run(value, id);
          return given instanceof WithPicture ? { ok: true, value: given.value, picture: given.picture } : { ok: true, value: given };
        } catch (error) {
          return refused(error instanceof ToolRefusal || error instanceof ViewRefusal ? error.message : 'The tool action could not be completed.');
        } finally {
          this.pendingBytes -= bytes;
        }
      });
      this.seen.set(id, { digest, result });
      this.tail = result;
      return result;
    } catch (error) {
      return refused(error instanceof ToolRefusal || error instanceof ViewRefusal ? error.message : 'The agent call is no longer authorized.');
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([this.tail, this.starting ?? Promise.resolve()]);
    this.seen.clear();
  }
}

// The opt-in transport cannot fall back to the native workspace process or
// bypass the broker by calling the old mediated tools directly.
export function brokeredTools<T extends { spawn: (argv: readonly string[], options?: SpawnOptions) => Promise<ExecutorChild> }>(tools: T, agent: AgentTools): T & { agent: AgentTools } {
  const denied = async (): Promise<never> => { throw new Error('Use the service-owned agent tool interface.'); };
  return {
    ...tools,
    agent,
    spawn: denied,
    ...('read' in tools ? { read: denied } : {}),
    ...('list' in tools ? { list: denied } : {}),
    ...('publish' in tools ? { publish: denied } : {}),
    ...('run' in tools ? { run: denied } : {}),
    ...('page' in tools ? { page: denied } : {}),
    ...('runCheck' in tools ? { runCheck: denied } : {}),
  };
}
