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
  // The stream ends without a last event; or the connection is dropped after the head and a first part of the
  // stream ('hard'); or it is closed, in good order, after the request was read and before anything was written ('silent').
  | { stop: 'quietly' | 'hard' | 'silent'; calls?: Call[] }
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

const HEAD_TURNS = 20;
const MARK = 'x-stand-in-id';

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
  // What the front listener has read and decided, by the id it puts on the request it hands on.
  const decided = new Map<string, { seen: OpenAiSeen; turn: OpenAiTurn }>();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = (await req.json()) as Record<string, unknown>;
      const { seen, turn } = decided.get(req.headers.get(MARK) ?? '') ?? { seen: { n: 0, path: '', headers: {}, body }, turn: { status: 500 } as OpenAiTurn };
      const id = { 'x-request-id': `req_${seen.n}` };
      if ('status' in turn) {
        if (turn.stuck === true) return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{')), cancel() {} }), { status: turn.status, headers: id });
        return new Response(typeof turn.body === 'string' ? turn.body : JSON.stringify(turn.body ?? {}), { status: turn.status, headers: { 'content-type': 'application/json', ...id, ...turn.headers } });
      }
      const sent = new TextEncoder().encode('raw' in turn ? turn.raw : streamOf(turn, String(body.model), seen.n));
      const hang = 'hang' in turn;
      if (hang) req.signal.addEventListener('abort', () => (dropped += 1), { once: true });
      let begun = false;
      return new Response(
        new ReadableStream({
          pull(controller) {
            if (!begun && sent.length > 0) {
              begun = true;
              controller.enqueue(sent);
            } else if (!hang) controller.close();
            else return new Promise(() => {});
          },
        }),
        { headers: { 'content-type': 'text/event-stream', ...id } },
      );
    },
  });
  // The front listener reads each request whole. Where the turn drops the connection it does so with an orderly
  // end after what it wrote, so that what was written reaches the client first on every system. Otherwise it
  // hands the request on to the server above.
  const head = (id: number): string => `HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\nconnection: close\r\nx-request-id: req_${id}\r\n\r\n`;
  type Conn = { buf: Buffer; onward: { end(): void } | null };
  const front = Bun.listen<Conn>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        socket.data = { buf: Buffer.alloc(0), onward: null };
      },
      data(socket, chunk) {
        const conn = socket.data;
        conn.buf = Buffer.concat([conn.buf, chunk]);
        for (;;) {
          const end = conn.buf.indexOf('\r\n\r\n');
          if (end < 0) return;
          const text = conn.buf.subarray(0, end).toString('latin1');
          const length = Number(/^content-length:\s*(\d+)/im.exec(text)?.[1] ?? 0);
          if (conn.buf.length < end + 4 + length) return;
          const bodyBytes = conn.buf.subarray(end + 4, end + 4 + length);
          conn.buf = conn.buf.subarray(end + 4 + length);
          const [line = '', ...lines] = text.split('\r\n');
          const path = line.split(' ')[1] ?? '';
          const headers = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
          const seen: OpenAiSeen = { n: requests.length + 1, path, headers, body: JSON.parse(bodyBytes.toString('utf8') || '{}') as Record<string, unknown> };
          requests.push(seen);
          const turn = answers(seen);
          if ('stop' in turn && turn.stop === 'silent') {
            socket.end();
            return;
          }
          if ('stop' in turn && turn.stop === 'hard') {
            const sent = Buffer.from(streamOf(turn, String(seen.body.model), seen.n));
            // Bun's client fails fetch() itself when the end comes in the same moment as the head, on any system.
            // So the head goes first, and the rest after the event loop has turned a number of times.
            socket.write(head(seen.n));
            let turns = 0;
            const rest = (): void => {
              if ((turns += 1) < HEAD_TURNS) return void setTimeout(rest, 0);
              socket.write(Buffer.concat([Buffer.from(`${sent.length.toString(16)}\r\n`), sent, Buffer.from('\r\n')]));
              socket.end();
            };
            rest();
            return;
          }
          const id = String(seen.n);
          decided.set(id, { seen, turn });
          conn.onward?.end();
          const request = Buffer.concat([Buffer.from(`${line}\r\n${MARK}: ${id}\r\nconnection: close\r\n${lines.filter((l) => !/^connection:/i.test(l)).join('\r\n')}\r\n\r\n`, 'latin1'), bodyBytes]);
          // Bun.serve answers a request that asked to close without saying so, and the client would keep the
          // connection for the next request while the front ends it. So the head that is handed back says that it
          // closes: the head is found whole first (it may come in several parts), its own `connection` header is
          // replaced, and what follows is passed on as it is.
          let headed: Buffer | null = Buffer.alloc(0);
          void Bun.connect({
            hostname: '127.0.0.1',
            port: Number(server.port),
            socket: {
              open(onward) {
                conn.onward = onward;
                onward.write(request);
              },
              data(_onward, back) {
                if (headed === null) return void socket.write(back);
                headed = Buffer.concat([headed, back]);
                const stop = headed.indexOf('\r\n\r\n');
                if (stop < 0) return;
                const [status = '', ...fields] = headed.subarray(0, stop).toString('latin1').split('\r\n');
                const rewritten = [status, ...fields.filter((l) => !/^connection:/i.test(l)), 'connection: close'].join('\r\n');
                const rest = headed.subarray(stop);
                headed = null;
                socket.write(Buffer.concat([Buffer.from(rewritten, 'latin1'), rest]));
              },
              // It was asked to close after its answer, so its end is the end of the answer.
              close() {
                socket.end();
              },
              error() {},
            },
          });
        }
      },
      close(socket) {
        socket.data.onward?.end();
      },
      error() {},
    },
  });
  return {
    url: `http://127.0.0.1:${front.port}/v1`,
    requests,
    dropped: () => dropped,
    answerWith: (next) => {
      answers = next;
    },
    stop: async () => {
      front.stop(true);
      await server.stop(true);
    },
  };
}
