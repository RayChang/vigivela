// A browser for the evaluator, on the project's own page: for a project that has no end-to-end tests, somebody who did not
// make the result opens it and goes through what was agreed. The page (the command the owner named for `vigivela open`),
// the browser and chrome-devtools-mcp, which drives it, run together behind one wall, in a copy of the order's files that is
// thrown away. So the page can reach nothing but what a check of the project reaches, and the browser nothing but the page.
// The agent has no program of its own there: it asks the service for each step, and the service writes each one down.
//
// chrome-devtools-mcp is part of this program at a fixed version (scripts/build.ts packs it), and this program's own
// executable runs it. What it would send on its own is turned off: figures of use, addresses to a service of Google's, the
// question for a newer version. The browser is the machine's: one without a window, since the wall of a Mac does not let a
// whole Chrome start.
import packed from '../../dist/browser/chrome-devtools-mcp.tgz' with { type: 'file' };
import { execFile } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CommandRun } from '../core/contracts.ts';
import { digestOf } from '../core/workspace.ts';
import { PAGE_TOOLS, type PageAnswer, type UsePage } from '../executor/page-tools.ts';
import { startChild, stopGroup, type ProcessRecord, type StartedChild } from '../executor/process.ts';
import { addressIn } from '../project/page.ts';
import { RUN_MARK, stopMarked } from './outside.ts';
import type { WalledCommand } from './wall.ts';

// --- What it needs of the machine -------------------------------------------------

const newest = (paths: string[]): string | undefined => paths.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);

// The browser to use, or null where none is found. `VIGIVELA_BROWSER` names one.
export function browserHere(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform = process.platform): string | null {
  const named = env.VIGIVELA_BROWSER;
  if (named !== undefined && named !== '') return existsSync(named) ? realpathSync(named) : null;
  const caches = platform === 'darwin' ? 'Library/Caches' : '.cache';
  const without = [
    env.PLAYWRIGHT_BROWSERS_PATH ? join(env.PLAYWRIGHT_BROWSERS_PATH, 'chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell') : null,
    join(home, caches, 'ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell'),
    join(home, '.cache/puppeteer/chrome-headless-shell/*/chrome-headless-shell-*/chrome-headless-shell'),
  ];
  for (const pattern of without) {
    const found = pattern === null ? undefined : newest(globSync(pattern));
    if (found !== undefined) return realpathSync(found);
  }
  // A whole one starts behind the wall of Linux only. One from a snap has a sandbox of its own, which does not.
  const whole = platform === 'linux' ? ['/opt/google/chrome/chrome', '/usr/lib/chromium/chromium', '/usr/lib64/chromium-browser/chromium-browser'] : [];
  return whole.find((path) => existsSync(path)) ?? null;
}

export const INSTALL_BROWSER = 'Install one that shows no window: npx playwright install --only-shell chromium. Or name one in VIGIVELA_BROWSER when the service starts.';

// chrome-devtools-mcp on the disk, below `dir`; unpacked at the first use of each version of it.
export async function unpacked(dir: string): Promise<string> {
  const bytes = readFileSync(packed);
  const place = join(dir, `chrome-devtools-mcp-${digestOf(bytes).slice(-12)}`);
  if (!existsSync(place)) {
    const made = `${place}.${process.pid}-${Date.now()}`;
    mkdirSync(made, { recursive: true, mode: 0o700 });
    try {
      await new Promise<void>((resolve, reject) => {
        const tar = execFile('tar', ['-xzf', '-', '-C', made], (error) => (error ? reject(new Error(`chrome-devtools-mcp could not be unpacked: ${error.message}`)) : resolve()));
        tar.stdin?.on('error', () => {});
        tar.stdin?.end(bytes);
      });
      renameSync(made, place);
    } catch (error) {
      rmSync(made, { recursive: true, force: true });
      // Another session may have been first.
      if (!existsSync(place)) throw error;
    }
  }
  return place;
}

const MAIN = 'out/Default/gen/src/bin/chrome-devtools-mcp.js';
const FLAGS = [
  '--headless',
  '--isolated',
  // The browser's own walls need what this wall refuses. This one stands in their place.
  '--chrome-arg=--no-sandbox',
  '--no-usage-statistics',
  '--no-performance-crux',
  '--no-file-navigations',
  '--no-javascript-evaluation',
  '--no-category-performance',
  '--no-category-memory',
  '--no-category-emulation',
  '--no-devtools-comments',
  '--viewport=1280x720',
];
const ENDED = 'vigivela: the page has ended';
// The page writes on the error output, and chrome-devtools-mcp alone on the standard output. A page that waits for its
// input to end finds it open and empty.
const LINE = `in="\${TMPDIR:-/tmp}/vigivela-page-$$"; mkfifo "$in"; (sh -c "$1" 0<>"$in" 2>&1; echo "${ENDED}") >&2 & shift; exec env BUN_BE_BUN=1 CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1 "$@" 2>/dev/null`;

// What to run behind the wall, and what it has to be shown for it. `tool`: where chrome-devtools-mcp is unpacked.
export function browserCommand({ page, tool, browser, program, mark }: { page: string; tool: string; browser: string; program: string; mark: string }): { argv: string[]; read: string[] } {
  return {
    argv: ['env', `${RUN_MARK}=${mark}`, 'sh', '-c', LINE, 'sh', page, program, join(tool, MAIN), `--executablePath=${browser}`, ...FLAGS],
    read: [tool, dirname(browser), program],
  };
}

// --- The session --------------------------------------------------------------------

export interface SessionEnd {
  // Every step, in the order it was made, with the start of what came of it.
  steps: string;
  // How many steps were made on the page once it was open.
  made: number;
  // The page and the browser were there to the end.
  held: boolean;
  gone: boolean;
}

const START_MS = 90_000;
const CALL_MS = 60_000;
export const MAX_STEPS = 150;
const TEXT_CHARS = 30_000;
// A step in the record: what was done, and what came of it. All steps a call may have are kept, so both are short.
const DONE_CHARS = 120;
const CAME_CHARS = 160;
const PAGE_SAID = 4_000;
const short = (text: string, most = 240): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};

interface Reply {
  id?: unknown;
  result?: { isError?: boolean; content?: { type?: string; text?: string; data?: string; mimeType?: string }[] };
  error?: { message?: string };
}

const TOOLS = new Map(PAGE_TOOLS.map((tool) => [tool.name, tool]));

// What came of a step, without what only the agent needs: the numbers of the elements, the headings, the word that it went well.
const cameOf = (text: string): string => short(text.replace(/^(?:Successfully |## ).*$/gm, '').replace(/\buid=\S+ /g, ''), CAME_CHARS) || 'done';

export class PageSession {
  // Where the page answers, once it does.
  address: string | null = null;
  readonly record: ProcessRecord;
  private readonly child: StartedChild;
  private readonly mark: string;
  private readonly waiting = new Map<number, (reply: Reply | null) => void>();
  private readonly steps: string[] = [];
  // What the page calls an element, by the number the agent has for it.
  private readonly elements = new Map<string, string>();
  private asked = 0;
  private made = 0;
  private said = '';
  private over = false;
  private listeners: (() => void)[] = [];
  private tail: Promise<unknown> = Promise.resolve();

  constructor(walled: WalledCommand, mark: string, startedAt: string) {
    this.mark = mark;
    this.child = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: 'browser', stdin: '', keepInput: true, onLine: (line) => this.heard(line), onError: (chunk) => this.told(chunk) }, startedAt);
    this.record = this.child.record;
    void this.child.exited.then(() => {
      this.over = true;
      for (const answer of this.waiting.values()) answer(null);
      this.waiting.clear();
      this.wake();
    });
  }

  private wake(): void {
    for (const listener of this.listeners.splice(0)) listener();
  }

  private heard(line: string): void {
    let reply: Reply;
    try {
      reply = JSON.parse(line) as Reply;
    } catch {
      return;
    }
    if (typeof reply.id !== 'number') return;
    const answer = this.waiting.get(reply.id);
    this.waiting.delete(reply.id);
    answer?.(reply);
  }

  private told(chunk: Buffer): void {
    this.said = (this.said + chunk.toString('utf8')).slice(-PAGE_SAID);
    this.address ??= addressIn(this.said);
    this.wake();
  }

  private ask(method: string, params: object, limitMs: number): Promise<Reply | null> {
    if (this.over) return Promise.resolve(null);
    const id = (this.asked += 1);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({ error: { message: `It did not answer within ${limitMs / 1000} s.` } });
      }, limitMs);
      this.waiting.set(id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      this.child.input?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  // Wait until the page answers, and open it. Throws, with the last lines the page wrote, where it does not.
  async open(signal: AbortSignal, limitMs = START_MS): Promise<void> {
    const until = Date.now() + limitMs;
    const lines = (): string => {
      const said = Bun.stripANSI(this.said).replaceAll(ENDED, '').trim();
      return said === '' ? ' It wrote nothing.' : ` It wrote last:\n${said.split('\n').slice(-12).join('\n')}`;
    };
    const ready = await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vigivela', version: '1' } }, limitMs);
    if (ready?.result === undefined) throw new Error('The browser could not be started.');
    this.child.input?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    while (this.address === null) {
      if (signal.aborted) throw new Error('It was stopped.');
      if (this.over || this.said.includes(ENDED)) throw new Error(`The page of the project ended before it was ready.${lines()}`);
      const left = until - Date.now();
      if (left <= 0) throw new Error(`The page of the project named no address within ${limitMs / 1000} s.${lines()}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(left, 500));
        this.listeners.push(() => (clearTimeout(timer), resolve()));
      });
    }
    // Some servers name their address a moment before they answer.
    for (;;) {
      const opened = await this.step('navigate_page', { type: 'url', url: this.address });
      if (!opened.failed && !/Unable to navigate/.test(opened.text)) return;
      if (signal.aborted) throw new Error('It was stopped.');
      if (this.over || Date.now() + 500 > until) throw new Error(`The page of the project did not open at ${this.address}: ${short(opened.text)}${lines()}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  private async step(name: string, given: Record<string, unknown>, limitMs = CALL_MS): Promise<PageAnswer> {
    const args = TOOLS.get(name)?.inputSchema.properties?.pageId !== undefined && given.pageId === undefined ? { pageId: 1, ...given } : given;
    const reply = await this.ask('tools/call', { name, arguments: args }, limitMs);
    if (reply === null) return { text: 'The browser has ended.', picture: null, failed: true };
    if (reply.result === undefined) return { text: reply.error?.message ?? 'The browser gave no answer.', picture: null, failed: true };
    const content = reply.result.content ?? [];
    const text = content.flatMap((c) => (c.type === 'text' && c.text !== undefined ? [c.text] : [])).join('\n');
    const image = content.find((c) => c.type === 'image' && c.data !== undefined);
    return {
      text: text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS)}\n(The rest is left out: ${text.length - TEXT_CHARS} characters.)` : text,
      picture: image?.data === undefined ? null : { data: image.data, type: image.mimeType ?? 'image/png' },
      failed: reply.result.isError === true,
    };
  }

  private learn(text: string): void {
    for (const [, uid = '', role = '', name = ''] of text.matchAll(/^\s*uid=(\S+) (\w+) "((?:[^"\\]|\\.)*)"/gm)) this.elements.set(uid, `${role} "${name.trim()}"`);
  }

  // A step in words a person can follow: the button that was clicked, and not its number.
  private inWords(name: string, args: Record<string, unknown>): string {
    const words = ({ uid, value, elements, pageId: _, includeSnapshot: __, ...rest }: Record<string, unknown>): string =>
      [
        uid === undefined ? '' : (this.elements.get(String(uid)) ?? `element ${String(uid)}`),
        value === undefined ? '' : `with ${JSON.stringify(value)}`,
        Array.isArray(elements) ? elements.map((one) => words(one as Record<string, unknown>)).join(', ') : '',
        Object.keys(rest).length === 0 ? '' : JSON.stringify(rest),
      ].filter(Boolean).join(' ');
    return short(`${name} ${words(args)}`, DONE_CHARS);
  }

  // One step of the agent's. They are made one after another, in the order they were asked for.
  call(name: string, args: Record<string, unknown>): Promise<PageAnswer> {
    const made = this.tail.then(async (): Promise<PageAnswer> => {
      const refused = (text: string): PageAnswer => ({ text, picture: null, failed: true });
      const tool = TOOLS.get(name);
      if (tool === undefined) return refused(`There is no tool ${short(name, 40)} here.`);
      const strange = Object.keys(args).filter((key) => tool.inputSchema.properties?.[key] === undefined);
      if (strange.length > 0) return refused(`${name} does not take ${strange.map((key) => short(key, 40)).join(', ')} here.`);
      if (this.made >= MAX_STEPS) return refused(`The page may be used for at most ${MAX_STEPS} steps in one call. Judge from what you have seen.`);
      this.made += 1;
      const words = this.inWords(name, args);
      const answer = await this.step(name, args);
      this.learn(answer.text);
      this.steps.push(`${this.made}. ${words} -> ${answer.failed ? 'refused: ' : ''}${cameOf(answer.text)}`);
      return answer;
    });
    this.tail = made.catch(() => undefined);
    return made;
  }

  // What the service itself looks at before the browser goes: the errors of the page, whether or not the agent did.
  private async errors(): Promise<string[]> {
    if (this.over || this.made === 0) return [];
    const { text, failed } = await this.step('list_console_messages', { types: ['error'], includePreservedMessages: true }, 5_000);
    return failed || !/msgid=/.test(text) ? [] : [`Errors of the page: ${short(text.slice(text.indexOf('msgid=')), 1_000)}`];
  }

  async end(graceMs = 2_000): Promise<SessionEnd> {
    // A step that is still under way is one that nobody waits for any more.
    await Promise.race([this.tail, new Promise((resolve) => setTimeout(resolve, 1_000))]);
    const held = !this.over && !this.said.includes(ENDED);
    const errors = await this.errors();
    this.over = true;
    this.child.input?.close();
    // It ends the browser by itself once nobody speaks to it any more; the rest is ended here.
    await Promise.race([this.child.ended, new Promise((resolve) => setTimeout(resolve, 300))]);
    const group = await stopGroup(this.record, graceMs);
    const marked = await stopMarked(this.mark, graceMs);
    this.child.release();
    return { steps: [...this.steps, ...errors].join('\n'), made: this.made, held, gone: group && marked };
  }
}

// --- What the evaluator is given ----------------------------------------------------

export interface PageTool {
  use: UsePage;
  // Ends the page and the browser, and records what was done there.
  end(): Promise<void>;
}

export interface PageAsked {
  // The run all steps are recorded as.
  runId: string;
  // The command that starts the page, the browser, and where chrome-devtools-mcp is unpacked.
  page: string;
  browser: string;
  dir: string;
  signal: AbortSignal;
  now: () => string;
  // Builds the wall for the command; `release` gives back what it stands in.
  wrap(argv: readonly string[], read: readonly string[]): Promise<WalledCommand>;
  started(record: ProcessRecord, at: string): void;
  ended(run: CommandRun | null): void;
  // Something of it could not be stopped.
  left(): void;
}

// Nothing is started before the first step. A page that did not open is not tried again in the same call.
export function pageTool(asked: PageAsked): PageTool {
  const ending = new AbortController();
  const signal = AbortSignal.any([asked.signal, ending.signal]);
  let live: { session: PageSession; walled: WalledCommand; since: number } | null = null;
  let opening: Promise<PageSession> | null = null;
  let problem: string | null = null;
  let told = false;

  const start = async (): Promise<PageSession> => {
    const { argv, read } = browserCommand({ page: asked.page, tool: await unpacked(asked.dir), browser: asked.browser, program: realpathSync(process.execPath), mark: asked.runId });
    const walled = await asked.wrap(argv, read);
    try {
      signal.throwIfAborted();
      const at = asked.now();
      live = { session: new PageSession(walled, asked.runId, at), walled, since: Date.now() };
      asked.started(live.session.record, at);
    } catch (error) {
      if (live === null) walled.release();
      throw error;
    }
    await live.session.open(signal);
    return live.session;
  };

  return {
    use: async (name, args) => {
      if (signal.aborted) throw new Error('The call has ended: the page is closed.');
      let session: PageSession;
      try {
        session = await (opening ??= start());
      } catch (error) {
        problem = (error as Error).message;
        return { text: `The project's page could not be opened: ${problem}`, picture: null, failed: true };
      }
      const answer = await session.call(name, args);
      if (told) return answer;
      told = true;
      return { ...answer, text: `The page is open at ${session.address}. What you do there is run ${asked.runId}: cite it for what you see there.\n\n${answer.text}` };
    },
    end: async () => {
      const stopped = asked.signal.aborted;
      ending.abort();
      // One that is only being prepared ends by itself.
      if (live === null) await opening?.catch(() => undefined);
      if (live === null) return;
      const { session, walled, since } = live as { session: PageSession; walled: WalledCommand; since: number };
      const { steps, held, gone } = await session.end();
      walled.release();
      if (!gone) return asked.left();
      const output = problem === null ? steps : `The page could not be opened: ${problem}`;
      asked.ended(
        stopped
          ? null
          : {
              runId: asked.runId,
              exitCode: problem === null && held ? 0 : 1,
              signal: null,
              timedOut: false,
              durationMs: Date.now() - since,
              outputBytes: Buffer.byteLength(output),
              outputDigest: digestOf(output),
              // The whole of it, longer than what is kept of a command: a person reads here what a pass rests on.
              outputTail: output,
            },
      );
    },
  };
}
