// The one tool Claude Code is given by the service: `run_check`, served over the program's own standard input and output
// (its control protocol, a server of the type `sdk`), so that no wall gets an opening. The way is documented as a part of
// the Agent SDK only: whether the program took the tool is read from the first line of its stream, and where it did not,
// the work goes on without it.
import { VERSION } from '../core/version.ts';
import type { RunnableChecks } from './adapter.ts';
import { isRecord, RUN_CHECK, RUN_CHECK_DESCRIPTION, runCheckSchema, runResultText } from './brief.ts';
import type { RoleRun } from './roles.ts';

const SERVER = 'vigivela';
// How the program names it to its agent, and in the list of its tools.
export const RUN_CHECK_TOOL = `mcp__${SERVER}__${RUN_CHECK}`;

// What the program is started with for it.
export const CONTROL_OPTIONS: readonly string[] = [
  '--input-format',
  'stream-json',
  '--strict-mcp-config',
  '--mcp-config',
  JSON.stringify({ mcpServers: { [SERVER]: { type: 'sdk', name: SERVER } } }),
  '--allowedTools',
  RUN_CHECK_TOOL,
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

// Whether the first line of the program's stream names the tool; null for any other line.
export function toolTaken(message: Record<string, unknown>): boolean | null {
  if (message.type !== 'system' || message.subtype !== 'init') return null;
  return Array.isArray(message.tools) && message.tools.includes(RUN_CHECK_TOOL);
}

// The answer to a request of the program, as the text to write; null for a line that asks nothing. What the program asks
// for besides the tool is refused: it was offered nothing else.
export async function answerTo(message: Record<string, unknown>, checks: RunnableChecks, run: (name: string) => Promise<RoleRun>): Promise<string | null> {
  if (message.type !== 'control_request' || typeof message.request_id !== 'string') return null;
  const requestId = message.request_id;
  const request = isRecord(message.request) ? message.request : {};
  if (request.subtype !== 'mcp_message' || request.server_name !== SERVER || !isRecord(request.message)) {
    return line({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'Vigivela serves nothing but its own tool.' } });
  }
  const reply = await served(request.message, checks, run);
  return line({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: reply } } });
}

async function served(message: Record<string, unknown>, checks: RunnableChecks, run: (name: string) => Promise<RoleRun>): Promise<object> {
  // A notification has no id, and wants no answer beyond that it came.
  const reply = (body: object): object => ({ jsonrpc: '2.0', ...(message.id === undefined ? {} : { id: message.id }), ...body });
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case 'initialize':
      return reply({ result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: VERSION } } });
    case 'tools/list':
      return reply({ result: { tools: [{ name: RUN_CHECK, description: RUN_CHECK_DESCRIPTION, inputSchema: runCheckSchema(checks) }] } });
    case 'tools/call': {
      const told = (text: string, isError: boolean): object => reply({ result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) } });
      const name = isRecord(params.arguments) ? params.arguments.name : undefined;
      if (params.name !== RUN_CHECK || typeof name !== 'string') return told(`The only tool is ${RUN_CHECK}; give the "name" of one check.`, true);
      try {
        return told(runResultText(await run(name)), false);
      } catch (error) {
        return told((error as Error).message, true);
      }
    }
    default:
      return reply(message.id === undefined ? { result: {} } : { error: { code: -32601, message: 'unknown method' } });
  }
}
