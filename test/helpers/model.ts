// Helpers for drills with the model API adapter. A listener of the test on
// the loopback takes the place of the model service and answers from a
// script, and a stand-in program takes the place of the credential store, so
// no drill uses a key, a login, a coding agent or a host other than the loopback.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addCleanup, makeProject, makeSandbox, runCli, startService, type CliResult, type Sandbox } from './harness.ts';
import { installFakeSecurity, type FakeSecurity } from './fake-security.ts';
import { writeFiles, type Drill } from './orders.ts';
import { violations } from './schema.ts';
import { wallEnv, type Engine } from './wall.ts';

// A made-up value in the shape of nothing in particular: it is what the store "holds".
export const STORED_KEY = 'made-up-not-a-key-7f3a';
export const CREDENTIAL = 'secret-service:test-key';

interface Counts {
  input?: number;
  output?: number;
  cacheWrite?: number;
  cacheRead?: number;
}

// One answer of the stand-in.
export type Turn =
  // The model's answer in the agreed shape, as the JSON text of a finished turn.
  | { answer: Record<string, unknown>; usage?: Counts }
  // A finished turn that is plain text.
  | { say: string; usage?: Counts }
  // The model asks for tool actions. `raw` is input text sent as it is, where it must not be valid JSON.
  | { calls: { name: string; input?: unknown; raw?: string }[]; say?: string; usage?: Counts; stop?: string }
  // The model declines; `calls` are what it had begun to ask for in that turn.
  | { refuse: string | null; calls?: { name: string; input?: unknown }[]; usage?: Counts }
  // An error in place of an answer. Unless `retry` says so, it is marked as one that is not to be asked again.
  | { fail: { status: number; type: string; message: string; retry?: boolean; headers?: Record<string, string> } }
  // Starts to answer and never finishes.
  | { hang: true }
  // Content blocks and a stop reason as given.
  | { blocks: Record<string, unknown>[]; stop: string; usage?: Counts; iterations?: Record<string, unknown>[]; model?: string };

export type Purpose = 'intake' | 'execute' | 'negotiate' | 'judge' | 'arbitrate' | 'resolve';

// The purpose of a call, read from the opening of its system text.
function purposeOf(system: string): Purpose {
  if (system.includes('intake step')) return 'intake';
  if (system.startsWith('You are the evaluator of Vigivela, a service that turns')) return 'negotiate';
  if (system.startsWith('You are the evaluator of Vigivela, a service that has work done')) return 'judge';
  if (system.startsWith('You are the arbiter of Vigivela')) return 'arbitrate';
  if (system.startsWith('You are the resolver of Vigivela')) return 'resolve';
  return 'execute';
}

// What the stand-in saw of one request.
export interface Seen {
  // The n-th request it got, from 1.
  n: number;
  // What the call is for, from the system text it was given: the work calls and the four judging roles.
  purpose: Purpose;
  // The system text and the names of the tools the request offers.
  system: string;
  tools: string[];
  // Turns the model had already taken in this conversation.
  turn: number;
  // The first message of the conversation: the service's brief.
  brief: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  // The schema the request carried for the answer (`output_config.format.schema`), or null where it carried none.
  schema: unknown;
  // Where the answer the stand-in gave breaks that schema: null where the request carried no schema or the turn was no final answer.
  violations: string[] | null;
}

export interface FakeModel {
  // The address the service is told to call.
  url: string;
  host: string;
  requests: Seen[];
  // Requests whose caller went away before they were answered.
  dropped(): number;
  // Replace how the stand-in answers.
  answerWith(answers: (seen: Seen) => Turn): void;
  stop(): Promise<void>;
}

const text = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : Array.isArray(value)
      ? value.map((b) => (typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'text' ? String((b as { text?: unknown }).text ?? '') : '')).join('')
      : '';

// The events of one streamed message, as the model service sends them.
function stream(turn: Exclude<Turn, { fail: unknown } | { hang: true }>, model: string, n: number): string {
  const counts = turn.usage ?? {};
  let blocks: Record<string, unknown>[];
  let stop: string;
  let details: Record<string, unknown> | null = null;
  if ('answer' in turn) {
    blocks = [{ type: 'text', text: JSON.stringify(turn.answer) }];
    stop = 'end_turn';
  } else if ('refuse' in turn) {
    blocks = (turn.calls ?? []).map((c, i) => ({ type: 'tool_use', id: `toolu_${n}_${i}`, name: c.name, input: c.input ?? {} }));
    stop = 'refusal';
    details = { type: 'refusal', category: turn.refuse, explanation: 'Declined by the stand-in.' };
  } else if ('blocks' in turn) {
    blocks = turn.blocks;
    stop = turn.stop;
  } else if ('calls' in turn) {
    blocks = [
      ...(turn.say === undefined ? [] : [{ type: 'text', text: turn.say }]),
      ...turn.calls.map((c, i) => ({ type: 'tool_use', id: `toolu_${n}_${i}`, name: c.name, input: c.input ?? {}, ...(c.raw === undefined ? {} : { raw: c.raw }) })),
    ];
    stop = turn.stop ?? 'tool_use';
  } else {
    blocks = [{ type: 'text', text: turn.say }];
    stop = 'end_turn';
  }
  const events: Record<string, unknown>[] = [
    {
      type: 'message_start',
      message: {
        id: `msg_${n}`,
        type: 'message',
        role: 'assistant',
        model: 'blocks' in turn && turn.model !== undefined ? turn.model : model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: counts.input ?? 100, cache_creation_input_tokens: counts.cacheWrite ?? 0, cache_read_input_tokens: counts.cacheRead ?? 0, output_tokens: 0 },
      },
    },
  ];
  blocks.forEach((block, index) => {
    if (block.type === 'text') {
      const said = String(block.text);
      events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      // In two pieces, as a stream comes.
      const half = Math.ceil(said.length / 2);
      for (const piece of [said.slice(0, half), said.slice(half)]) if (piece !== '') events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } });
    } else if (block.type === 'tool_use') {
      const input = typeof block.raw === 'string' ? block.raw : JSON.stringify(block.input);
      events.push({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      const half = Math.ceil(input.length / 2);
      for (const piece of [input.slice(0, half), input.slice(half)]) if (piece !== '') events.push({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: piece } });
    } else {
      events.push({ type: 'content_block_start', index, content_block: block });
    }
    events.push({ type: 'content_block_stop', index });
  });
  events.push({
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null, ...(details === null ? {} : { stop_details: details }) },
    usage: { output_tokens: counts.output ?? 20, ...('blocks' in turn && turn.iterations !== undefined ? { iterations: turn.iterations } : {}) },
  });
  events.push({ type: 'message_stop' });
  return events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

// The schema a request asks the answer to follow, if it names one.
function formatSchemaOf(body: Record<string, unknown>): unknown {
  const config = body.output_config;
  if (typeof config !== 'object' || config === null) return null;
  const format = (config as { format?: unknown }).format;
  if (typeof format !== 'object' || format === null) return null;
  return (format as { schema?: unknown }).schema ?? null;
}

// Start the stand-in for the model service. It answers every request with
// `{ fail }` until a test says how.
export function startFakeModel(): FakeModel {
  let answers: (seen: Seen) => Turn = () => ({ fail: { status: 500, type: 'api_error', message: 'The stand-in has no script.' } });
  let dropped = 0;
  const requests: Seen[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = (await req.json()) as Record<string, unknown>;
      const messages = Array.isArray(body.messages) ? (body.messages as { role?: unknown; content?: unknown }[]) : [];
      const seen: Seen = {
        n: requests.length + 1,
        purpose: purposeOf(text(body.system)),
        system: text(body.system),
        tools: Array.isArray(body.tools) ? (body.tools as { name: string }[]).map((t) => t.name) : [],
        turn: messages.filter((m) => m.role === 'assistant').length,
        brief: text(messages[0]?.content),
        path: `${url.pathname}${url.search}`,
        headers: Object.fromEntries(req.headers.entries()),
        body,
        schema: formatSchemaOf(body),
        violations: null,
      };
      requests.push(seen);
      const turn = answers(seen);
      if ('answer' in turn && seen.schema !== null) seen.violations = violations(seen.schema, turn.answer);
      if ('fail' in turn) {
        return new Response(JSON.stringify({ type: 'error', error: { type: turn.fail.type, message: turn.fail.message } }), {
          status: turn.fail.status,
          headers: { 'content-type': 'application/json', 'request-id': `req_${seen.n}`, ...(turn.fail.retry === true ? {} : { 'x-should-retry': 'false' }), ...turn.fail.headers },
        });
      }
      const headers = { 'content-type': 'text/event-stream', 'request-id': `req_${seen.n}` };
      if ('hang' in turn) {
        req.signal.addEventListener('abort', () => (dropped += 1), { once: true });
        const begun = stream({ say: '' }, String(body.model), seen.n).split('\n\n')[0] ?? '';
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(`${begun}\n\n`));
            },
            cancel() {},
          }),
          { headers },
        );
      }
      return new Response(stream(turn, String(body.model), seen.n), { headers });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    host: `127.0.0.1:${server.port}`,
    requests,
    dropped: () => dropped,
    answerWith: (next) => {
      answers = next;
    },
    stop: () => server.stop(true),
  };
}

// Answers by what the person asked for: the first scenario whose `match` is
// in the brief. A step is the turn of that number in the conversation, or a
// function of what was seen.
export interface Scenario {
  match: string;
  intake?: Turn[] | ((seen: Seen) => Turn);
  execute?: Turn[] | ((seen: Seen) => Turn);
  // The turns of a judging role's call, by role.
  negotiate?: Turn[] | ((seen: Seen) => Turn);
  judge?: Turn[] | ((seen: Seen) => Turn);
  arbitrate?: Turn[] | ((seen: Seen) => Turn);
  resolve?: Turn[] | ((seen: Seen) => Turn);
}

export function scripted(scenarios: Scenario[]): (seen: Seen) => Turn {
  return (seen) => {
    const scenario = scenarios.find((s) => seen.brief.includes(s.match));
    const steps = scenario?.[seen.purpose];
    const turn = typeof steps === 'function' ? steps(seen) : steps?.[seen.turn];
    return turn ?? { fail: { status: 500, type: 'api_error', message: `The stand-in has no ${seen.purpose} turn ${seen.turn} for this request.` } };
  };
}

export interface FakeStore {
  dir: string;
  // Every lookup so far, as the arguments the store's program got.
  lookups(): string[][];
  // Put an entry in the store, or take it out.
  set(name: string, value: string | null): Promise<void>;
}

// Put a stand-in `secret-tool` first on the PATH of the service. It answers
// `lookup service vigivela account <name>` from files, as the real one
// answers from the desktop's store.
export async function useFakeStore(sb: Sandbox, entries: Record<string, string> = { 'test-key': STORED_KEY }): Promise<FakeStore> {
  const dir = join(sb.base, 'fake-store');
  await mkdir(join(dir, 'bin'), { recursive: true });
  await mkdir(join(dir, 'entries'), { recursive: true });
  const program = join(dir, 'bin', 'secret-tool');
  await writeFile(
    program,
    `#!/bin/sh
# A stand-in for secret-tool, for tests.
printf '%s\\n' "$*" >> "${dir}/lookups.log"
[ "$1" = lookup ] && [ "$2" = service ] && [ "$3" = vigivela ] && [ "$4" = account ] || exit 2
[ -f "${dir}/entries/$5" ] || exit 1
cat "${dir}/entries/$5"
`,
  );
  await chmod(program, 0o755);
  const store: FakeStore = {
    dir,
    lookups: () =>
      existsSync(join(dir, 'lookups.log'))
        ? readFileSync(join(dir, 'lookups.log'), 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split(' '))
        : [],
    set: async (name, value) => {
      const file = join(dir, 'entries', name);
      if (value === null) await Bun.file(file).delete();
      else await writeFile(file, value);
    },
  };
  for (const [name, value] of Object.entries(entries)) await store.set(name, value);
  sb.env.PATH = `${join(dir, 'bin')}:${sb.env.PATH ?? ''}`;
  return store;
}

export interface ModelDrill extends Drill {
  model: FakeModel;
  store: FakeStore;
  // On a Mac, the stand-in `security` first on the PATH of the service: no drill reaches a keychain. Null elsewhere.
  security: FakeSecurity | null;
  // The billing source the owner agrees to: the key at the reference, sent to the stand-in.
  billing: string;
}

export function chooseModel(d: Pick<ModelDrill, 'sb' | 'project' | 'billing'>, extra: string[] = [], credential = CREDENTIAL): Promise<CliResult> {
  const billing = extra.includes('--billing') ? [] : ['--billing', d.billing];
  return runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', credential, ...billing, ...extra, '--json']);
}

// A registered project with the given files, a stand-in model service that
// answers from `answers`, a stand-in store, and a running service pointed at
// both. Without `choose: false` the owner chooses the model API for the
// project. The wall is the machine's default unless `wall` says otherwise:
// the model is called by the service, so no wall stands in its way.
export async function setupModel(
  answers: (seen: Seen) => Turn,
  files: Record<string, string> = {},
  options: { choose?: boolean; wall?: 'off' | Engine; env?: Record<string, string>; settings?: string[]; prepare?: (sb: Sandbox) => Promise<void> } = {},
): Promise<ModelDrill> {
  const sb = await makeSandbox();
  if (options.wall === 'off') sb.env.VIGIVELA_WALL = 'off';
  else if (options.wall !== undefined) Object.assign(sb.env, wallEnv(options.wall));
  // No coding agent is to be found, whatever this machine has installed.
  sb.env.VIGIVELA_CLAUDE = join(sb.base, 'no-claude');
  const model = startFakeModel();
  addCleanup(() => model.stop());
  model.answerWith(answers);
  sb.env.VIGIVELA_MODEL_API_URL = model.url;
  Object.assign(sb.env, options.env ?? {});
  const store = await useFakeStore(sb);
  const security = process.platform === 'darwin' ? installFakeSecurity(join(sb.base, 'fake-security')) : null;
  if (security !== null) sb.env.PATH = `${security.bin}:${sb.env.PATH ?? ''}`;
  await options.prepare?.(sb);
  const project = await makeProject(sb, 'project');
  await writeFiles(project, files);
  const service = await startService(sb);
  const init = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  const d: ModelDrill = { sb, project, service, model, store, security, billing: `api_key:${CREDENTIAL}@${model.host}` };
  if (options.choose !== false) {
    const chosen = await chooseModel(d, options.settings ?? []);
    assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  }
  return d;
}

// What the model was told about the tool actions of its previous turn: the
// tool results in the last message of a request.
export function told(seen: Seen): { content: string; isError: boolean }[] {
  const messages = Array.isArray(seen.body.messages) ? (seen.body.messages as { role?: unknown; content?: unknown }[]) : [];
  const last = messages.at(-1);
  if (last?.role !== 'user' || !Array.isArray(last.content)) return [];
  return (last.content as { type?: unknown; content?: unknown; is_error?: unknown }[])
    .filter((b) => b.type === 'tool_result')
    .map((b) => ({ content: text(b.content), isError: b.is_error === true }));
}

// The files of the sandbox that hold a value, apart from where the stand-in
// store keeps it: the database, the logs the service wrote, the project and
// anything a process left behind.
export function filesHolding(sb: Sandbox, value: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (file !== join(sb.base, 'fake-store', 'entries')) walk(file);
      } else if (entry.isFile() && readFileSync(file).includes(value)) found.push(file);
    }
  };
  walk(sb.base);
  return found;
}

// Every tool result the model was told so far in a conversation, in order.
export function toldAll(seen: Seen): { content: string; isError: boolean }[] {
  const messages = Array.isArray(seen.body.messages) ? (seen.body.messages as { role?: unknown; content?: unknown }[]) : [];
  return messages
    .filter((m) => m.role === 'user' && Array.isArray(m.content))
    .flatMap((m) => (m.content as { type?: unknown; content?: unknown; is_error?: unknown }[]).filter((b) => b.type === 'tool_result').map((b) => ({ content: text(b.content), isError: b.is_error === true })));
}

// The IDs of the runs the service told the model of in a conversation (the `run_command` results).
export function runIdsToldTo(seen: Seen): string[] {
  return toldAll(seen).flatMap((r) => (r.isError ? [] : [...r.content.matchAll(/^Run (run_\w+)$/gm)].map((m) => String(m[1]))));
}
