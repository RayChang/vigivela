// The tools Claude Code is given by the service: `run_check` for a worker, those of the browser for an evaluator. They are
// served over the program's own standard input and output (its control protocol, a server of the type `sdk`), so that no
// wall gets an opening. The way is documented as a part of
// the Agent SDK only: whether the program took the tools is read from the first line of its stream, and where it did not,
// the work goes on without it.
import { VERSION } from '../core/version.ts';
import type { RunnableChecks } from './adapter.ts';
import { isRecord, RUN_CHECK, RUN_CHECK_DESCRIPTION, runCheckSchema, runResultText } from './brief.ts';
import { PAGE_TOOLS, type UsePage } from './page-tools.ts';
import type { RoleRun } from './roles.ts';

const SERVER = 'vigivela';
// How the program names a tool to its agent, and in the list of its tools.
const named = (tool: string): string => `mcp__${SERVER}__${tool}`;
export const RUN_CHECK_TOOL = named(RUN_CHECK);

export interface ServedTool {
  name: string;
  description: string;
  inputSchema: object;
  // What it throws is told to the agent, as it is said.
  call(args: Record<string, unknown>): Promise<{ text: string; picture?: { data: string; type: string } | null; failed?: boolean }>;
}

export const checkTool = (checks: RunnableChecks, run: (name: string) => Promise<RoleRun>): ServedTool => ({
  name: RUN_CHECK,
  description: RUN_CHECK_DESCRIPTION,
  inputSchema: runCheckSchema(checks),
  call: async ({ name }) => {
    if (typeof name !== 'string') throw new Error(`Give the "name" of one check.`);
    return { text: runResultText(await run(name)) };
  },
});

export const pageTools = (use: UsePage): ServedTool[] => PAGE_TOOLS.map((tool) => ({ ...tool, call: (args) => use(tool.name, args) }));

// What the program is started with for them.
export const controlOptions = (tools: readonly ServedTool[]): string[] => [
  '--input-format',
  'stream-json',
  '--strict-mcp-config',
  '--mcp-config',
  JSON.stringify({ mcpServers: { [SERVER]: { type: 'sdk', name: SERVER } } }),
  '--allowedTools',
  tools.map((tool) => named(tool.name)).join(','),
];

// How long the program waits for a tool, in milliseconds.
export const TOOL_LIMIT_VARIABLE = 'MCP_TOOL_TIMEOUT';

const line = (message: object): string => `${JSON.stringify(message)}\n`;

// What is written on the program's standard input at the start: the protocol is opened, and the work is asked for.
export function openingLines(prompt: string): string {
  return (
    line({ type: 'control_request', request_id: 'open', request: { subtype: 'initialize', hooks: null } }) +
    line({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content: prompt } })
  );
}

// Whether the first line of the program's stream names the tools; null for any other line.
export function toolsTaken(message: Record<string, unknown>, tools: readonly ServedTool[]): boolean | null {
  if (message.type !== 'system' || message.subtype !== 'init') return null;
  const has = message.tools;
  return Array.isArray(has) && tools.every((tool) => has.includes(named(tool.name)));
}

// The answer to a request of the program, as the text to write; null for a line that asks nothing. What the program asks
// for besides the tools is refused: it was offered nothing else.
export async function answerTo(message: Record<string, unknown>, tools: readonly ServedTool[]): Promise<string | null> {
  if (message.type !== 'control_request' || typeof message.request_id !== 'string') return null;
  const requestId = message.request_id;
  const request = isRecord(message.request) ? message.request : {};
  if (request.subtype !== 'mcp_message' || request.server_name !== SERVER || !isRecord(request.message)) {
    return line({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'Vigivela serves nothing but its own tools.' } });
  }
  const reply = await served(request.message, tools);
  return line({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: reply } } });
}

async function served(message: Record<string, unknown>, tools: readonly ServedTool[]): Promise<object> {
  // A notification has no id, and wants no answer beyond that it came.
  const reply = (body: object): object => ({ jsonrpc: '2.0', ...(message.id === undefined ? {} : { id: message.id }), ...body });
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case 'initialize':
      return reply({ result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: VERSION } } });
    case 'tools/list':
      return reply({ result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    case 'tools/call': {
      const told = (text: string, isError: boolean, picture?: { data: string; type: string } | null): object =>
        reply({ result: { content: [{ type: 'text', text }, ...(picture ? [{ type: 'image', data: picture.data, mimeType: picture.type }] : [])], ...(isError ? { isError } : {}) } });
      const tool = tools.find((t) => t.name === params.name);
      if (tool === undefined) return told(`There is no such tool. There ${tools.length === 1 ? 'is' : 'are'}: ${tools.map((t) => t.name).join(', ')}.`, true);
      try {
        const { text, failed, picture } = await tool.call(isRecord(params.arguments) ? params.arguments : {});
        return told(text, failed === true, picture);
      } catch (error) {
        return told((error as Error).message, true);
      }
    }
    default:
      return reply(message.id === undefined ? { result: {} } : { error: { code: -32601, message: 'unknown method' } });
  }
}
