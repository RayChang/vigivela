// The tools of chrome-devtools-mcp that the evaluator is offered, as its fixed version describes them. They are kept in
// src/executor/page-tools.json, so that an agent can be told of them before any browser is started. After another version is
// taken: bun run scripts/page-tools.ts. test/unit/browser.test.ts holds the file against the package.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const OFFERED = ['navigate_page', 'take_snapshot', 'click', 'fill', 'fill_form', 'press_key', 'type_text', 'wait_for', 'handle_dialog', 'take_screenshot', 'list_console_messages', 'get_console_message', 'list_network_requests', 'get_network_request', 'list_pages'] as const;
// Nothing is written to a file of the evaluator's choice.
const LEFT_OUT = ['filePath', 'requestFilePath', 'responseFilePath'];
const root = join(import.meta.dir, '..');
export const KEPT = join(root, 'src/executor/page-tools.json');

interface Tool {
  name: string;
  description: string;
  inputSchema: { type: string; properties?: Record<string, unknown>; required?: string[] };
}

export async function toolsOfPackage(): Promise<Tool[]> {
  const main = join(root, 'node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js');
  const child = spawn(process.execPath, [main, '--headless', '--isolated', '--no-usage-statistics', '--no-performance-crux'], { env: { ...process.env, CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
  const say = (message: object): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  try {
    const all = await new Promise<Tool[]>((resolve, reject) => {
      let text = '';
      child.on('exit', () => reject(new Error('chrome-devtools-mcp ended without naming its tools.')));
      child.stdout.on('data', (chunk: Buffer) => {
        text += chunk.toString('utf8');
        for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n')) {
          const message = JSON.parse(text.slice(0, at)) as { id?: number; result?: { tools?: Tool[] } };
          text = text.slice(at + 1);
          if (message.id === 1) {
            say({ method: 'notifications/initialized' });
            say({ id: 2, method: 'tools/list', params: {} });
          }
          if (message.id === 2) resolve(message.result?.tools ?? []);
        }
      });
      say({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'vigivela', version: '1' } } });
    });
    return OFFERED.map((name) => {
      const tool = all.find((t) => t.name === name);
      if (tool === undefined) throw new Error(`chrome-devtools-mcp has no tool ${name} any more.`);
      const { type, properties = {}, required } = tool.inputSchema;
      const kept = Object.fromEntries(Object.entries(properties).filter(([key]) => !LEFT_OUT.includes(key)));
      return { name, description: tool.description, inputSchema: { type, properties: kept, ...(required ? { required } : {}) } };
    });
  } finally {
    child.kill();
  }
}

if (import.meta.main) writeFileSync(KEPT, `${JSON.stringify(await toolsOfPackage(), null, 2)}\n`);
