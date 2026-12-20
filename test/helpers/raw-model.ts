// A stand-in for the model service that works on the bare connection, where
// the one in model.ts answers through a server of its own: it can drop a
// connection before or within an answer, and it counts what arrives.
import { createServer, type AddressInfo, type Socket } from 'node:net';

export type RawAct =
  // The connection ends with no answer, or after the beginning of one.
  | { drop: 'before' | 'within' }
  // An answer with an error status.
  | { status: number; type: string; headers?: Record<string, string>; code?: string }
  // Status 200, the beginning of an answer, and then an error in the stream.
  | { streamError: string }
  // A finished turn: the model asks for a directory, or gives text.
  | { look: true }
  | { say: string };

export interface RawModel {
  url: string;
  host: string;
  // Each request that arrived, by the turn of the conversation it asks for (from 1).
  arrived: number[];
  // Connections opened so far.
  connections(): number;
  stop(): Promise<void>;
}

const START = { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 0 } } };
const event = (e: { type: string }): string => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const chunk = (s: string): string => `${Buffer.byteLength(s).toString(16)}\r\n${s}\r\n`;
const OPEN = 'HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n';

function turnOf(act: { look: true } | { say: string }): string {
  const look = 'look' in act;
  return [
    START,
    { type: 'content_block_start', index: 0, content_block: look ? { type: 'tool_use', id: 'toolu_1', name: 'list_files', input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: look ? { type: 'input_json_delta', partial_json: '{"path":"."}' } : { type: 'text_delta', text: act.say } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: look ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ]
    .map(event)
    .join('');
}

// `acts` says what the n-th arrival (from 1) gets, given the turn it asks for.
// A connection stays open after an answer, so that a client that keeps it uses it again.
export async function startRawModel(acts: (n: number, turn: number) => RawAct): Promise<RawModel> {
  const arrived: number[] = [];
  const open = new Set<Socket>();
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => {});
    let held: Buffer = Buffer.alloc(0);
    socket.on('data', (data: Buffer) => {
      // The secure beginning of a connection, which this stand-in does not speak.
      if (held.length === 0 && data[0] === 0x16) return void socket.end();
      held = Buffer.concat([held, data]);
      for (;;) {
        const end = held.indexOf('\r\n\r\n');
        if (end < 0) return;
        const size = Number(/content-length: (\d+)/i.exec(held.subarray(0, end).toString())?.[1] ?? 0);
        if (held.length < end + 4 + size) return;
        const body = JSON.parse(held.subarray(end + 4, end + 4 + size).toString()) as { messages?: unknown[]; input?: unknown[] };
        held = held.subarray(end + 4 + size);
        const turn = ((body.messages ?? body.input ?? []).length + 1) / 2;
        arrived.push(turn);
        const act = acts(arrived.length, turn);
        if ('drop' in act) {
          if (act.drop === 'before') socket.end();
          else {
            socket.write(OPEN + chunk(event(START)));
            // Long enough for the beginning of the answer to be read on its own.
            setTimeout(() => socket.end(), 40);
          }
        } else if ('status' in act) {
          const said = JSON.stringify({ type: 'error', error: { type: act.type, message: 'said the service', ...(act.code === undefined ? {} : { details: { error_code: act.code } }) } });
          const headers = Object.entries({ 'content-type': 'application/json', 'content-length': String(said.length), ...act.headers });
          socket.write(`HTTP/1.1 ${act.status} No\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${said}`);
        } else if ('streamError' in act) {
          socket.write(`${OPEN}${chunk(event(START) + `event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: act.streamError, message: 'said in the stream' } })}\n\n`)}0\r\n\r\n`);
        } else {
          socket.write(`${OPEN}${chunk(turnOf(act))}0\r\n\r\n`);
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `http://${host}`,
    host,
    arrived,
    connections: () => connections,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of open) socket.destroy();
      }),
  };
}
