// Claude Code, behind Vigivela's wall, asks for a check by name, and this program, outside, runs it behind a second wall
// (the way of tasks/2026-12-23-release-0.2.3/experiments/asked-command.ts). The check takes `seconds` and then prints a word
// that cannot be guessed: an answer that holds the word shows that the agent waited for it.
// Uses the subscription of the machine: one short conversation. No rule of the wall is changed.
//   bun long-check.ts <seconds> [--safe-mode] [--tool-limit <ms>] [--no-agent-wall]
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { claudeCodeNeeds } from '../../../src/executor/claude-code.ts';
import { detectWall, findProgram, type WallNeeds } from '../../../src/engine/wall.ts';

const args = process.argv.slice(2);
const seconds = Number(args[0]);
const has = (flag: string): boolean => args.includes(flag);
const toolLimit = has('--tool-limit') ? args[args.indexOf('--tool-limit') + 1] : undefined;
const home = join(homedir(), '.cache', 'vigivela-tests', '2026-12-27');
mkdirSync(home, { recursive: true });
const base = realpathSync(mkdtempSync(join(home, 'long-')));
const work = join(base, 'work');
for (const dir of ['helpers', 'work']) mkdirSync(join(base, dir));
writeFileSync(join(work, 'README.md'), 'A project with one check.\n');
const word = randomBytes(6).toString('hex');
const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const start = async (argv: string[], writable: boolean, needs?: WallNeeds, env: NodeJS.ProcessEnv = process.env) => {
  const walled = await wall.wrap(argv, { root: work, source: work, writable }, env, needs);
  const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  child.once('close', () => walled.release());
  return child;
};
async function check(): Promise<{ code: unknown; output: string }> {
  const child = await start(['/bin/sh', '-c', `sleep ${seconds}; echo "the word is ${word}"; touch ${work}/x 2>/dev/null && echo WRITABLE || echo read-only`], false);
  child.stdin.end();
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const code = await new Promise((resolve) => child.once('close', (c, signal) => resolve(c ?? signal)));
  return { code, output };
}

const program = findProgram('claude', process.env.PATH) ?? '';
const asked = claudeCodeNeeds(process.env, program);
const env = { ...process.env, ...(toolLimit === undefined ? {} : { MCP_TOOL_TIMEOUT: toolLimit }) };
const needs = { ...asked, inherit: [...asked.inherit, 'MCP_TOOL_TIMEOUT'] };
const tool = { name: 'run_check', description: 'Run a check of the project by its name and get its exit code and output. It may take several minutes.', inputSchema: { type: 'object', properties: { name: { type: 'string', enum: ['unit'] } }, required: ['name'], additionalProperties: false } };
const argv = [program, '-p', ...(has('--safe-mode') ? ['--safe-mode'] : []), '--tools', 'Read,Glob,Grep,Edit,Write', '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { vigivela: { type: 'sdk', name: 'vigivela' } } }), '--allowedTools', 'mcp__vigivela__run_check', '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--model', 'haiku'];
const at = performance.now();
const child = await start(argv, true, needs, env);
const say = (message: object): void => void child.stdin.write(`${JSON.stringify(message)}\n`);
let errors = '';
child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
const limit = setTimeout(() => process.kill(-(child.pid ?? 0), 'SIGKILL'), (seconds + 120) * 1000);
const step = (what: string): void => console.log(`${String(Math.round((performance.now() - at) / 100) / 10).padStart(6)} s  ${what}`);
let answer = '';
async function reply(message: { id?: unknown; method?: string; params?: { protocolVersion?: string } }): Promise<object> {
  const result = (value: object): object => ({ jsonrpc: '2.0', id: message.id, result: value });
  if (message.method === 'initialize') return result({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'vigivela', version: '0' } });
  if (message.method === 'tools/list') return result({ tools: [tool] });
  if (message.method === 'tools/call') {
    step('asked for the check');
    const done = await check();
    step(`the check ended: exit ${String(done.code)}, ${done.output.trim().replace(/\n/g, ', ')}`);
    return result({ content: [{ type: 'text', text: `exit code ${String(done.code)}\n${done.output}` }] });
  }
  return message.id === undefined ? { jsonrpc: '2.0', result: {} } : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unknown method' } };
}
say({ type: 'control_request', request_id: 'one', request: { subtype: 'initialize', hooks: null } });
say({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: 'Run the check "unit" once with the tool you have for it, wait for it, and answer with the word it prints and nothing else. If you have no such tool or it gives no word, answer: none.' } });
for await (const line of createInterface({ input: child.stdout })) {
  let m: any; // The program's own stream: read here for a trial only.
  try { m = JSON.parse(line); } catch { continue; }
  if (m.type === 'control_request' && m.request?.subtype === 'mcp_message') {
    void reply(m.request.message).then((mcp_response) => say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { mcp_response } } }));
  } else if (m.type === 'control_request') step(`another request: ${m.request?.subtype} ${JSON.stringify(m.request).slice(0, 200)}`);
  else if (m.type === 'control_response' && m.response?.subtype === 'error') step(`refused: ${m.response.error}`);
  else if (m.type === 'system' && m.subtype === 'init') step(`Claude Code ${m.claude_code_version}; tools: ${m.tools?.join(', ')}; servers: ${JSON.stringify(m.mcp_servers)}`);
  else if (m.type === 'user') for (const part of m.message?.content ?? []) if (part.type === 'tool_result') step(`the agent got: ${JSON.stringify(part.content).slice(0, 160)}${part.is_error ? ' (as an error)' : ''}`);
  if (m.type === 'rate_limit_event') step(`limit: ${m.rate_limit_info?.status} ${m.rate_limit_info?.rateLimitType ?? ''} ${m.rate_limit_info?.utilization ?? ''}`);
  if (m.type === 'result') { answer = String(m.result ?? ''); step(`result: ${m.subtype}, ${m.num_turns} turns, answer "${answer.slice(0, 120)}"`); child.stdin.end(); }
}
clearTimeout(limit);
if (errors) console.log('stderr:', errors.slice(-600));
console.log(answer.includes(word) ? 'THE AGENT WAITED AND GOT THE WORD' : 'THE AGENT DID NOT GET THE WORD');
await wall.close();
rmSync(base, { recursive: true, force: true });
process.exit(0);
