// A real browser for the one walk through the page (test/integration/dashboard.test.ts), driven over its own debugging
// port, so that no package is needed. A machine without one skips the walk.
import { spawn } from 'node:child_process';
import { existsSync, globSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

// The tests run with a home directory of their own, and a browser is installed in the real one.
const home = userInfo().homedir;
const PLACES = [
  ...globSync(join(home, '.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell')).sort().reverse(),
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
// VIGIVELA_TEST_BROWSER names another one, or "none".
export const BROWSER: string | undefined = process.env.VIGIVELA_TEST_BROWSER === 'none' ? undefined : (process.env.VIGIVELA_TEST_BROWSER ?? PLACES.find((path) => existsSync(path)));

export interface Tab {
  go: (address: string) => Promise<void>;
  // The value of an expression in the page.
  read: <T>(expression: string) => Promise<T>;
  // Errors nobody caught in the page.
  errors: string[];
  close: () => Promise<void>;
}

interface Told {
  id?: number;
  method?: string;
  result?: unknown;
  error?: { message: string };
  params?: { exceptionDetails?: { exception?: { description?: string }; text?: string } };
}

// `profile`: an empty directory of the test's.
export async function openTab(browser: string, profile: string): Promise<Tab> {
  // A Mac takes the language of the page from its own settings, unless --accept-lang names one.
  // The tests have a home of their own, where a Mac finds no keychain: without the mock one the browser waits for a person.
  const child = spawn(browser, ['--headless=new', '--use-mock-keychain', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=1440,900', '--lang=en-US', '--accept-lang=en-US', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const address = await new Promise<string>((resolve, reject) => {
    let said = '';
    child.stderr.on('data', (chunk: Buffer) => {
      said += chunk.toString();
      const found = /ws:\/\/\S+/.exec(said);
      if (found) resolve(found[0]);
    });
    child.once('error', reject);
    child.once('exit', () => reject(new Error(`The browser ended before it was ready: ${said.slice(-500)}`)));
  });
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const waiting = new Map<number, (told: Told) => void>();
  const errors: string[] = [];
  let count = 0;
  socket.onmessage = (event) => {
    const told = JSON.parse(String(event.data)) as Told;
    if (told.id !== undefined) waiting.get(told.id)?.(told);
    else if (told.method === 'Runtime.exceptionThrown') errors.push(told.params?.exceptionDetails?.exception?.description ?? told.params?.exceptionDetails?.text ?? 'unknown');
  };
  const send = async <T>(method: string, params: object = {}, sessionId?: string): Promise<T> => {
    const id = ++count;
    const told = await new Promise<Told>((resolve) => {
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    if (told.error) throw new Error(`${method}: ${told.error.message}`);
    return told.result as T;
  };
  const { targetId } = await send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  return {
    errors,
    go: async (to) => void (await send('Page.navigate', { url: to }, sessionId)),
    read: async <T>(expression: string) => (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value,
    close: async () => {
      socket.close();
      child.kill('SIGKILL');
      await ended;
    },
  };
}
