// Claude Code behind the wall asks for a command, and this program, outside, runs it behind a second wall: the same work
// copy, no network, no login. The request comes over the agent's own standard output (Claude Code's control protocol, by
// which its SDK serves tools of the calling program), so the wall of the agent needs no opening.
// Uses the subscription of the machine: one short conversation. No rule of the wall is changed.
//   bun asked-command.ts <work dir> <model> [--safe-mode]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { claudeCodeNeeds } from '../../../src/executor/claude-code.ts';
import { detectWall, findProgram, type WallNeeds } from '../../../src/engine/wall.ts';

const [work = '', model = 'haiku', ...flags] = process.argv.slice(2);
const dir = realpathSync(work);
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-exp-')));
mkdirSync(join(base, 'helpers'));
const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const view = { root: dir, source: dir, writable: true };
const start = async (argv: string[], needs?: WallNeeds) => {
  const walled = await wall.wrap(argv, view, process.env, needs);
  const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  child.once('close', () => walled.release());
  return child;
};

// The command, behind the second wall.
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

const program = findProgram('claude', process.env.PATH) ?? '';
const needs = claudeCodeNeeds(process.env, program);
const login = needs.read[1] ?? '';
console.log('the command\'s wall, asked directly:');
console.log('  login    ', (await run(`cat ${login} >/dev/null 2>&1 && echo READABLE || echo "not there"`)).output.trim());
console.log('  home     ', (await run(`ls -A ${homedir()} | wc -l`)).output.trim(), 'entries');
console.log('  network  ', (await run('curl -sS -m 5 https://api.anthropic.com 2>&1 | head -c 100')).output.trim() || 'silent');

const tool = { name: 'run_command', description: 'Run a shell command in the project directory and get its exit code and output. There is no network. Use it to run the tests.', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'], additionalProperties: false } };
const argv = [program, '-p', ...flags, '--tools', 'Read,Glob,Grep,Edit,Write', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { vigivela: { type: 'sdk', name: 'vigivela' } } }), '--allowedTools', 'mcp__vigivela__run_command', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', model];
const at = performance.now();
const child = await start(argv, needs);
const say = (message: object): void => void child.stdin.write(`${JSON.stringify(message)}\n`);
let errors = '';
child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
const limit = setTimeout(() => process.kill(-(child.pid ?? 0), 'SIGKILL'), 120_000);
const step = (what: string): void => console.log(`${String(Math.round((performance.now() - at) / 100) / 10).padStart(6)} s  ${what}`);

async function answer(message: { id?: unknown; method?: string; params?: { arguments?: { command?: string }; protocolVersion?: string } }): Promise<object> {
  const reply = (result: object): object => ({ jsonrpc: '2.0', id: message.id, result });
  if (message.method === 'initialize') return reply({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'vigivela', version: '0' } });
  if (message.method === 'tools/list') return reply({ tools: [tool] });
  if (message.method === 'tools/call') {
    const command = String(message.params?.arguments?.command);
    const done = await run(command);
    step(`asked to run: ${command}  ->  exit ${String(done.code)}, ${done.ms} ms`);
    return reply({ content: [{ type: 'text', text: `exit code ${String(done.code)}\n${done.output}` }] });
  }
  return message.id === undefined ? { jsonrpc: '2.0', result: {} } : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unknown method' } };
}

say({ type: 'control_request', request_id: 'one', request: { subtype: 'initialize', hooks: null } });
say({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: 'The test of this project fails. Run it with `node --test`, find the fault, put it right in the source and not in the test, and run the test again to show that it passes. Then answer in one sentence.' } });
for await (const line of createInterface({ input: child.stdout })) {
  let m: any;
  try {
    m = JSON.parse(line);
  } catch {
    continue;
  }
  if (m.type === 'control_request' && m.request?.subtype === 'mcp_message') {
    say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mcp_response: await answer(m.request.message) } } });
  } else if (m.type === 'control_request') step(`another request: ${m.request?.subtype}`);
  else if (m.type === 'control_response' && m.response?.subtype === 'error') step(`refused: ${m.response.error}`);
  else if (m.type === 'system' && m.subtype === 'init') step(`tools: ${m.tools?.join(', ')}; servers: ${JSON.stringify(m.mcp_servers)}`);
  else if (m.type === 'assistant') for (const part of m.message?.content ?? []) if (part.type === 'tool_use' || part.type === 'text') step(part.type === 'text' ? `says: ${part.text.slice(0, 200)}` : `uses ${part.name}`);
  if (m.type === 'rate_limit_event') step(`limit: ${m.rate_limit_info?.status} ${m.rate_limit_info?.rateLimitType ?? ''} ${m.rate_limit_info?.utilization ?? ''}`);
  if (m.type === 'result') {
    step(`result: ${m.subtype}, ${m.num_turns} turns, list price ${m.total_cost_usd} USD, refused: ${JSON.stringify(m.permission_denials?.map((d: any) => d.tool_name))}`);
    child.stdin.end();
  }
}
clearTimeout(limit);
if (errors) console.log('stderr:', errors.slice(-600));
console.log('the test, run once more by this program: exit', (await run('node --test')).code);
await wall.close();
rmSync(base, { recursive: true, force: true });
process.exit(0);
