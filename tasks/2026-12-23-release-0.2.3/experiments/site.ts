// A web server with one page and one answer of its own; then a real browser opens it, types, presses the button, reads
// what the page says and takes a picture. Everything runs in this one process tree, so behind one wall.
//   bun site.ts <the browser's program> <page.html> <picture.png>
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [browser = '', page = '', picture = ''] = process.argv.slice(2);
const step = (what: string): void => console.log(`${String(Math.round(performance.now())).padStart(5)} ms  ${what}`);
const server = Bun.serve({ port: Number(process.argv[5] ?? 0), hostname: '127.0.0.1', fetch: async (request) => (request.method === 'POST' ? new Response(`Thank you, ${await request.text()}`) : new Response(Bun.file(page))) });
const url = `http://127.0.0.1:${server.port}/`;
step(`server listens at ${url}`);
step(`the server answers: ${(await fetch(url)).status}`);
if (browser === '') process.exit(0);
const child = spawn(browser, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-pipe', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'p-'))}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let words = '';
child.stderr?.on('data', (chunk: Buffer) => (words += chunk.toString()));
child.once('exit', (code, signal) => {
  step(`the browser ended: ${code ?? signal}\n${words.slice(-1500)}`);
  process.exit(1);
});
const [out, back] = [child.stdio[3] as NodeJS.WritableStream, child.stdio[4] as NodeJS.ReadableStream];
const waiting = new Map<number, (value: any) => void>();
let rest = '';
let next = 0;
back.on('data', (chunk: Buffer) => {
  const parts = (rest + chunk.toString()).split('\0');
  rest = parts.pop() ?? '';
  for (const part of parts) {
    const message = JSON.parse(part);
    if (message.error) console.log('error', message.error.message);
    waiting.get(message.id)?.(message.result);
  }
});
const send = (method: string, params: object = {}, sessionId?: string): Promise<any> => new Promise((done) => {
  const id = ++next;
  waiting.set(id, done);
  out.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
});
step(`the browser answers: ${(await send('Browser.getVersion')).product}`);
const { targetId } = await send('Target.createTarget', { url });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const run = async (expression: string): Promise<unknown> => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;
const until = async (expression: string): Promise<unknown> => {
  for (let i = 0; i < 100; i += 1) {
    const value = await run(expression);
    if (value) return value;
    await Bun.sleep(50);
  }
  return 'never';
};
step(`the page: ${String(await until("document.querySelector('h1')?.textContent"))}`);
await run("document.getElementById('name').value='Ada'; document.getElementById('send').click()");
step(`after the button: ${String(await until("/Thank/.test(out.textContent) && out.textContent"))}`);
const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
writeFileSync(picture, Buffer.from(shot.data, 'base64'));
step(`picture: ${Buffer.from(shot.data, 'base64').length} bytes`);
step(`the outside: ${await fetch('https://example.com', { signal: AbortSignal.timeout(4000) }).then((r) => `reached (${r.status})`, (e: Error) => `not reached (${e.name})`)}`);
child.removeAllListeners('exit');
child.kill('SIGKILL');
process.exit(0);
