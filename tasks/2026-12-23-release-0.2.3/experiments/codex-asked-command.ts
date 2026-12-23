// The same for Codex with its own instructions and its own way of editing kept: its shell is switched off, and commands go
// to a tool of ours (a dynamic tool of its app server), which this program runs behind a second wall with no network and
// no login. Codex reads the machine's login where it lies and cannot renew it: the host for that is not opened.
//   bun codex-asked-command.ts <work dir> [--free]     --free: only what costs nothing (account, limits, thread)
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { detectWall, findProgram, type WallNeeds } from '../../../src/engine/wall.ts';

const [work = '', free] = process.argv.slice(2);
const dir = realpathSync(work);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-exp-')));
mkdirSync(join(base, 'helpers'));
const home = realpathSync(mkdtempSync('/var/tmp/vgv-codex-'));
const login = join(homedir(), '.codex', 'auth.json');
symlinkSync(login, join(home, 'auth.json'));
const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const start = async (argv: string[], needs?: WallNeeds) => {
  const walled = await wall.wrap(argv, { root: dir, source: dir, writable: true }, { ...process.env, CODEX_HOME: home }, needs);
  const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  child.once('close', () => walled.release());
  return child;
};
async function run(command: string): Promise<{ code: unknown; output: string; ms: number }> {
  const at = performance.now();
  const child = await start(['/bin/sh', '-c', command]);
  child.stdin.end();
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const limit = setTimeout(() => process.kill(-(child.pid ?? 0), 'SIGKILL'), 20_000);
  const code = await new Promise((resolve) => child.once('close', (c, signal) => resolve(c ?? signal)));
  clearTimeout(limit);
  return { code, output: output.slice(-4000), ms: Math.round(performance.now() - at) };
}
console.log('the command\'s wall, asked directly: login', (await run(`cat ${login} >/dev/null 2>&1 && echo READABLE || echo "not there"`)).output.trim());

const program = realpathSync(findProgram('codex', process.env.PATH) ?? '');
const child = await start([program, 'app-server'], { hosts: ['chatgpt.com'], read: [program, join(dirname(program), 'codex-code-mode-host'), login], write: [home], inherit: ['CODEX_HOME'] });
let errors = '';
child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
const at = performance.now();
const step = (what: string): void => console.log(`${String(Math.round((performance.now() - at) / 100) / 10).padStart(6)} s  ${what}`);
const send = (message: object): void => void child.stdin.write(`${JSON.stringify(message)}\n`);
const waiting = new Map<number, (m: any) => void>();
let next = 0;
const ask = (method: string, params: object): Promise<any> => new Promise((done) => {
  const id = ++next;
  waiting.set(id, done);
  send({ id, method, params });
});
let over: () => void = () => undefined;
const completed = new Promise<void>((resolve) => (over = resolve));
const limit = setTimeout(() => (step('ended by the time limit'), over()), 150_000);
child.once('close', (code) => (step(`codex ended: ${code}`), over()));
createInterface({ input: child.stdout }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === undefined) return void waiting.get(m.id)?.(m);
  if (m.method === 'item/tool/call') {
    const command = String(m.params.arguments?.command);
    return void run(command).then((done) => {
      step(`asked to run: ${command}  ->  exit ${String(done.code)}, ${done.ms} ms`);
      send({ id: m.id, result: { success: true, contentItems: [{ type: 'inputText', text: `exit code ${String(done.code)}\n${done.output}` }] } });
    });
  }
  if (m.id !== undefined) step(`another request: ${m.method}`);
  if (m.method === 'item/completed' && !['userMessage', 'reasoning', 'dynamicToolCall'].includes(m.params.item.type)) step(`${m.params.item.type}: ${JSON.stringify(m.params.item.text ?? m.params.item.changes?.map((c: any) => c.path) ?? m.params.item).slice(0, 260)} ${m.params.item.status ?? ''}`);
  if (m.method === 'turn/completed') {
    step(`turn: ${m.params.turn.status} ${m.params.turn.error?.message ?? ''}`);
    over();
  }
});
await ask('initialize', { clientInfo: { name: 'vigivela', version: '0' }, capabilities: { experimentalApi: true } });
send({ method: 'initialized' });
const limits = (await ask('account/rateLimits/read', {})).result?.rateLimits;
step(`plan's limits used: ${limits?.primary?.usedPercent}% of the short one, ${limits?.secondary?.usedPercent}% of the long one`);
const thread = await ask('thread/start', {
  cwd: dir, approvalPolicy: 'never', sandbox: 'danger-full-access', ephemeral: true,
  config: { 'features.shell_tool': false, 'features.unified_exec': false, 'features.apps': false, 'features.plugins': false, 'features.image_generation': false, 'features.browser_use': false, 'features.computer_use': false, web_search: 'disabled', model_reasoning_effort: 'low' },
  developerInstructions: 'You have no shell. To run a command in the project, call run_command. There is no network.',
  dynamicTools: [{ type: 'function', name: 'run_command', description: 'Run a shell command in the project directory and get its exit code and output.', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'], additionalProperties: false }, deferLoading: false }],
});
step(thread.error ? `no thread: ${thread.error.message}` : `thread with ${thread.result.model}`);
if (free === undefined && !thread.error) {
  const turn = await ask('turn/start', { threadId: thread.result.thread.id, input: [{ type: 'text', text: 'The test of this project fails. Run it with `node --test`, find the fault, put it right in the source and not in the test, and run the test again to show that it passes. Then answer in one sentence.' }] });
  if (turn.error) step(`no turn: ${turn.error.message}`);
  else await completed;
}
clearTimeout(limit);
child.stdin.end();
child.removeAllListeners('close');
process.kill(-(child.pid ?? 0), 'SIGKILL');
if (errors) console.log('stderr:', errors.slice(-900));
console.log('the test, run once more by this program: exit', (await run('node --test')).code);
await wall.close();
for (const path of [base, home]) rmSync(path, { recursive: true, force: true });
process.exit(0);
