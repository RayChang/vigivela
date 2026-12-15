// A listener of the test on the loopback in place of OpenAI's Responses API.
// It answers from a script, so no test uses a key or another host.

export interface OpenAiCounts {
  input?: number;
  output?: number;
}

type Call = { name: string; arguments: string; status?: string };

// One answer of the stand-in.
export type OpenAiTurn =
  // A finished turn: reasoning, text and tool calls, in that order.
  | { say?: string; phase?: 'commentary' | 'final_answer'; calls?: Call[]; usage?: OpenAiCounts | null }
  // The model declines, after the tool calls it had begun.
  | { refuse: string; calls?: Call[]; usage?: OpenAiCounts | null }
  // The turn is cut off. What it held so far was sent.
  | { cut: string; calls?: Call[]; usage?: OpenAiCounts | null }
  // The provider gives up in the middle of the stream, in one of its two ways.
  | { break: { code: string; message: string }; as: 'response.failed' | 'error' }
  // The stream ends without a last event, or the connection is dropped.
  | { stop: 'quietly' | 'hard'; calls?: Call[] }
  // Starts to answer and never finishes.
  | { hang: true }
  // An answer that is no stream of events. `stuck`: its body never ends.
  | { status: number; body?: unknown; headers?: Record<string, string>; stuck?: boolean }
  // The text of the stream, as it is.
  | { raw: string };

export interface OpenAiSeen {
  // The n-th request, from 1.
  n: number;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface FakeOpenAi {
  url: string;
  requests: OpenAiSeen[];
  // Requests whose caller went away before they were answered.
  dropped(): number;
  answerWith(answers: (seen: OpenAiSeen) => OpenAiTurn): void;
  stop(): Promise<void>;
}

const event = (value: Record<string, unknown>): string => `event: ${String(value.type)}\ndata: ${JSON.stringify(value)}\n\n`;

function itemsOf(turn: OpenAiTurn, n: number): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [{ id: `rs_${n}`, type: 'reasoning', summary: [], encrypted_content: `sealed-${n}` }];
  if ('say' in turn && turn.say !== undefined) {
    items.push({
      id: `msg_${n}`,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      ...(turn.phase === undefined ? {} : { phase: turn.phase }),
      content: [{ type: 'output_text', text: turn.say, annotations: [], logprobs: [] }],
    });
  }
  if ('calls' in turn) {
    (turn.calls ?? []).forEach((c, i) => items.push({ id: `fc_${n}_${i}`, type: 'function_call', call_id: `call_${n}_${i}`, name: c.name, arguments: c.arguments, status: c.status ?? 'completed' }));
  }
  if ('refuse' in turn) items.push({ id: `msg_${n}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: turn.refuse }] });
  return items;
}

function streamOf(turn: Exclude<OpenAiTurn, { status: number } | { raw: string }>, model: string, n: number): string {
  const items = itemsOf(turn, n);
  const response = (status: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: `resp_${n}`, object: 'response', model, status, error: null, incomplete_details: null, output: items, ...extra });
  const begun = event({ type: 'response.created', response: response('in_progress', { output: [] }) });
  if ('hang' in turn) return begun;
  const sent = begun + items.map((item, i) => event({ type: 'response.output_item.done', output_index: i, item })).join('');
  if ('stop' in turn) return sent;
  if ('break' in turn) {
    return sent + (turn.as === 'error' ? event({ type: 'error', ...turn.break, param: null }) : event({ type: 'response.failed', response: response('failed', { error: turn.break, usage: null }) }));
  }
  const counts = turn.usage === undefined ? {} : turn.usage;
  const usage = counts === null ? null : { input_tokens: counts.input ?? 100, output_tokens: counts.output ?? 20, total_tokens: (counts.input ?? 100) + (counts.output ?? 20) };
  if ('cut' in turn) return sent + event({ type: 'response.incomplete', response: response('incomplete', { incomplete_details: { reason: turn.cut }, usage }) });
  return sent + event({ type: 'response.completed', response: response('completed', { usage }) });
}

// Start the stand-in.
export function startFakeOpenAi(): FakeOpenAi {
  let answers: (seen: OpenAiSeen) => OpenAiTurn = () => ({ status: 500, body: { error: { message: 'The stand-in has no script.', type: 'server_error', code: null } } });
  let dropped = 0;
  const requests: OpenAiSeen[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = (await req.json()) as Record<string, unknown>;
      const seen: OpenAiSeen = { n: requests.length + 1, path: `${url.pathname}${url.search}`, headers: Object.fromEntries(req.headers.entries()), body };
      requests.push(seen);
      const turn = answers(seen);
      const id = { 'x-request-id': `req_${seen.n}` };
      if ('status' in turn) {
        if (turn.stuck === true) return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{')), cancel() {} }), { status: turn.status, headers: id });
        return new Response(typeof turn.body === 'string' ? turn.body : JSON.stringify(turn.body ?? {}), { status: turn.status, headers: { 'content-type': 'application/json', ...id, ...turn.headers } });
      }
      const sent = new TextEncoder().encode('raw' in turn ? turn.raw : streamOf(turn, String(body.model), seen.n));
      const hang = 'hang' in turn;
      const hard = 'stop' in turn && turn.stop === 'hard';
      if (hang) req.signal.addEventListener('abort', () => (dropped += 1), { once: true });
      let begun = false;
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (!begun && sent.length > 0) {
              begun = true;
              controller.enqueue(sent);
            } else if (hard) controller.error(new Error('dropped'));
            else if (!hang) controller.close();
            else return new Promise(() => {});
          },
        }),
        { headers: { 'content-type': 'text/event-stream', ...id } },
      );
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    requests,
    dropped: () => dropped,
    answerWith: (next) => {
      answers = next;
    },
    stop: () => server.stop(true),
  };
}
