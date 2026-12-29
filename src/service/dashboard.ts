// The page the service serves on this machine, and who may use it (`vigivela dashboard`).
//
// Any program on the machine, and any web site open in the owner's browser, can send a request to a port of 127.0.0.1.
// The page's own files are given to all of them, as nothing private is in them. Everything else needs the page's key:
// - The key lives only here, in memory, from when the port is opened until it is given up. What answers at the same
//   address later gets what a browser kept for it, and by then the key is worth nothing.
// - A browser gets it for a ticket, which works once and for ten minutes. A ticket is asked for over the service's socket
//   in a person's name (src/service/control.ts), so a process the service started gets none.
// - It is sent as a header. A browser sends a cookie to every port of this address, the owner's other servers included.
//
// The key opens PAGE_METHODS (src/core/protocol.ts) and nothing else of the service.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'bun';
import { SCHEMA_VERSION, type DashboardTicket, type DashboardView } from '../core/contracts.ts';
import { httpStatusFor, isErrorCode, VigivelaError } from '../core/errors.ts';
import { PAGE_METHODS, type Answer, type PageMethod } from '../core/protocol.ts';
import { pageRemedy } from '../core/words.ts';

// "VGVL" on the keys of a phone.
export const DEFAULT_PORT = 8485;
const ADDRESS = '127.0.0.1';
const TICKET_MS = 10 * 60_000;
const MAX_BYTES = 1024 * 1024;
// Bun ends a connection that is silent for ten seconds, and some answers ask the agents' programs first.
const SILENT_SECONDS = 120;
const SENT_MS = 200;
// How long the answers under way are waited for when the port is given up. Those that take longer do not arrive.
const GRACE_MS = 1_000;
const LAUNCH = /^dashboard-[\w-]+\.html$/;
export const KEY_HEADER = 'vigivela-key';

// The port the page is to have, 0 for none, and who says so. `wrong`: what was said is no port.
export interface DashboardPort {
  port: number;
  from: DashboardView['from'];
  wrong?: string;
}

// The service's environment wins whenever it is set, as it does for the wall's directories; then the machine's settings.
export function dashboardPort(env: NodeJS.ProcessEnv, set: number | null): DashboardPort {
  const named = env.VIGIVELA_DASHBOARD;
  if (named !== undefined && named !== '') {
    const port = named === 'off' ? 0 : /^\d{4,5}$/.test(named) ? Number(named) : NaN;
    if (!(port === 0 || (port >= 1024 && port <= 65535))) return { port: 0, from: 'environment', wrong: `VIGIVELA_DASHBOARD is "off" or a port from 1024 to 65535, not "${named}".` };
    return { port, from: 'environment' };
  }
  return set === null ? { port: DEFAULT_PORT, from: 'default' } : { port: set, from: 'machine' };
}

// A file of the page: where it lies, and what it is.
export interface PageFile {
  path: string;
  type: string;
}

export interface DashboardOptions {
  // By their addresses; "/" is the page itself, which every address without a file of its own gets.
  files: Record<string, PageFile>;
  // Only its owner can look into it: the files that lead a browser here lie there for a moment.
  dir: string;
  port: () => DashboardPort;
  answer: (method: PageMethod, params: unknown) => Promise<Answer>;
  log: (line: string) => void;
  now?: () => number;
}

const RULES =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HEADERS = {
  'content-security-policy': RULES,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  // The next service at this address may be of another version.
  'cache-control': 'no-store',
};
const LOOPBACK = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/;

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();
const secret = (): string => randomBytes(32).toString('base64url');
const refusal = (code: 'not_authorized' | 'invalid_request' | 'service_unavailable', message: string): Answer => ({ ok: false, error: { code, message } });
const json = (answer: unknown, status: number): Response => Response.json(answer, { status, headers: HEADERS });

interface Open {
  server: Server<undefined>;
  port: number;
  key: string;
}

export class Dashboard {
  private readonly o: DashboardOptions;
  private open: Open | null = null;
  // Why the port asked for could not be opened.
  private failed: { status: 'taken' | 'failed'; detail: string } | null = null;
  // By the digest of the ticket.
  private readonly tickets = new Map<string, { expires: number; file: string; timer: ReturnType<typeof setTimeout> }>();
  // What the service is asked for now. A request that is still being sent is not among them: whoever sends it decides
  // how long that takes, and needs no key for it.
  private readonly underWay = new Set<Promise<unknown>>();
  // One change of the port after the other: each finds the one before it done.
  private turn: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(o: DashboardOptions) {
    this.o = o;
    // Of a service that was killed.
    for (const name of readdirSync(o.dir)) if (LAUNCH.test(name)) rmSync(join(o.dir, name), { force: true });
  }

  // Open the page at the port it is to have now; nothing changes where it has it already. Never throws: a port that is
  // taken does not stop the service, and the page does not move to another, as nobody would find it there.
  settle(): Promise<void> {
    const mine = this.turn.then(() => this.reach());
    // One that fails tells whoever asked for it, and holds neither the next one nor the stop.
    this.turn = mine.catch(() => {});
    return mine;
  }

  private async reach(): Promise<void> {
    if (this.stopped) return;
    if (this.open !== null && this.open.port === this.o.port().port) return;
    await this.close();
    if (this.stopped) return;
    // Asked again: it may have been changed while the old port was given up.
    const { port, wrong } = this.o.port();
    this.failed = null;
    if (wrong !== undefined) return this.o.log(`dashboard: not opened: ${wrong}`);
    if (port === 0) return this.o.log('dashboard: turned off');
    try {
      this.open = { server: this.listen(port), port, key: secret() };
      this.o.log(`dashboard: http://${ADDRESS}:${port}/`);
    } catch (error) {
      this.failed = whyNot(error, port);
      this.o.log(`dashboard: not opened: ${this.failed.detail}`);
    }
  }

  // Whether a port can be had, before it is written down. Throws where it cannot.
  tryOut(port: number): void {
    if (port === 0 || port === this.open?.port) return;
    try {
      void this.listen(port).stop(true);
    } catch (error) {
      throw new VigivelaError('invalid_request', `Nothing was changed: ${whyNot(error, port).detail}`, { port });
    }
  }

  view(): DashboardView {
    const { port, from, wrong } = this.o.port();
    const at = { schemaVersion: SCHEMA_VERSION, port: port === 0 ? null : port, from } as const;
    if (wrong !== undefined) return { ...at, status: 'failed', address: null, detail: wrong };
    if (port === 0) return { ...at, status: 'off', address: null, detail: null };
    if (this.open?.port === port) return { ...at, status: 'open', address: `http://${ADDRESS}:${port}/`, detail: null };
    return { ...at, status: this.failed?.status ?? 'failed', address: null, detail: this.failed?.detail ?? 'The page is not open.' };
  }

  ticket(): DashboardTicket {
    if (this.open === null) {
      const view = this.view();
      throw new VigivelaError('dashboard_unavailable', `${view.status === 'off' ? 'The page is turned off.' : `The page is not open. ${view.detail}`} ${pageRemedy(view)}`, { status: view.status, port: view.port });
    }
    const { port } = this.open;
    const value = secret();
    const address = `http://${ADDRESS}:${port}/#ticket=${value}`;
    const file = join(this.o.dir, `dashboard-${randomBytes(9).toString('base64url')}.html`);
    writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Vigivela</title><meta http-equiv="refresh" content="0;url=${address}">\n`, { mode: 0o600, flag: 'wx' });
    const id = digest(value).toString('hex');
    const timer = setTimeout(() => this.take(id), TICKET_MS);
    timer.unref();
    const expires = this.now() + TICKET_MS;
    this.tickets.set(id, { expires, file, timer });
    return { schemaVersion: SCHEMA_VERSION, address, file, port, expiresAt: new Date(expires).toISOString() };
  }

  // No request is taken any more. It ends when nothing asks the service for anything here, as its database is closed next.
  async stop(): Promise<void> {
    this.stopped = true;
    await this.turn;
    await this.close();
    await Promise.allSettled([...this.underWay]);
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  // Give the port up, and with it the key and every ticket.
  private async close(): Promise<void> {
    const was = this.open;
    this.open = null;
    for (const id of [...this.tickets.keys()]) this.take(id);
    if (!was) return;
    if (this.underWay.size > 0) await Promise.race([Promise.allSettled([...this.underWay]), Bun.sleep(GRACE_MS)]);
    // Their answers are on their way; a browser that does not read them does not hold the port.
    for (let waited = 0; was.server.pendingRequests > 0 && waited < SENT_MS; waited += 10) await Bun.sleep(10);
    // At once, not by a plain stop() first: after one, Bun 1.3.14 goes on answering the connections that are open.
    await was.server.stop(true);
  }

  // A ticket works once: whoever asks for it takes it away. Whether it was good.
  private take(id: string): boolean {
    const ticket = this.tickets.get(id);
    if (!ticket) return false;
    this.tickets.delete(id);
    clearTimeout(ticket.timer);
    rmSync(ticket.file, { force: true });
    return ticket.expires > this.now();
  }

  private listen(port: number): Server<undefined> {
    return Bun.serve({
      hostname: ADDRESS,
      port,
      development: false,
      idleTimeout: SILENT_SECONDS,
      maxRequestBodySize: MAX_BYTES,
      fetch: (request) => this.respond(request),
      error: () => json(refusal('invalid_request', 'The request could not be read.'), 400),
    });
  }

  private async respond(request: Request): Promise<Response> {
    const host = request.headers.get('host') ?? '';
    // A name of another place that leads here is how a web site would get around the rule below (DNS rebinding).
    if (!LOOPBACK.test(host)) return new Response('This page is only there for this machine.\n', { status: 421, headers: HEADERS });
    // Behind SSH the port of the address is another than ours, and the same as that of the page that asks.
    const origin = request.headers.get('origin');
    if (origin !== null && origin !== `http://${host}`) return json(refusal('not_authorized', 'Another page may not ask here.'), 403);
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return this.file(request.method, pathname);
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...HEADERS, allow: 'POST' } });
    const { open } = this;
    if (open === null) return json(refusal('service_unavailable', 'The page is being closed.'), 503);
    if (pathname === '/api/enter') {
      const { ticket } = ((await body(request)) ?? {}) as { ticket?: unknown };
      if (typeof ticket !== 'string' || !this.take(digest(ticket).toString('hex'))) return json(refusal('not_authorized', 'This ticket was used or is over. A new one: vigivela dashboard'), 401);
      return json({ ok: true, result: { key: open.key } }, 200);
    }
    const presented = request.headers.get(KEY_HEADER);
    if (presented === null || !timingSafeEqual(digest(presented), digest(open.key))) return json(refusal('not_authorized', 'This browser was not let in, or the service started again since. Run: vigivela dashboard'), 401);
    const method = PAGE_METHODS.find((name) => pathname === `/api/ask/${name}`);
    if (method === undefined) return json(refusal('invalid_request', 'The page cannot ask for this.'), 404);
    const params = await body(request);
    if (params === undefined) return json(refusal('invalid_request', 'The request must be JSON.'), 400);
    // The key was good when the request began; its body may have taken until after the port was given up.
    if (this.open !== open) return json(refusal('service_unavailable', 'The page is being closed.'), 503);
    const asked = this.o.answer(method, params);
    this.underWay.add(asked);
    const answer = await asked.finally(() => this.underWay.delete(asked));
    return json(answer, answer.ok ? 200 : isErrorCode(answer.error.code) ? httpStatusFor(answer.error.code) : 500);
  }

  private file(method: string, pathname: string): Response {
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405, headers: { ...HEADERS, allow: 'GET, HEAD' } });
    const own = Object.hasOwn(this.o.files, pathname) ? this.o.files[pathname] : undefined;
    // An address with a dot in its last part asks for a file, and there is none.
    if (own === undefined && /\.[^/]*$/.test(pathname)) return new Response('There is no such file.\n', { status: 404, headers: HEADERS });
    const file = own ?? (this.o.files['/'] as PageFile);
    return new Response(method === 'HEAD' ? null : Bun.file(file.path), { headers: { ...HEADERS, 'content-type': file.type } });
  }
}

function whyNot(error: unknown, port: number): { status: 'taken' | 'failed'; detail: string } {
  if ((error as { code?: unknown }).code === 'EADDRINUSE') return { status: 'taken', detail: `Another program has port ${port}.` };
  return { status: 'failed', detail: `Port ${port} could not be opened: ${error instanceof Error ? error.message : String(error)}.` };
}

// The parameters of a request; undefined where they are not JSON.
async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
