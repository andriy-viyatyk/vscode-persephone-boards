// One job: the MCP method handling (initialize, ping, tools/list, tools/call) over JSON-RPC messages. No HTTP, no `vscode`.
import { callToolDefinition, CALL_TOOL_NAME } from './callToolDefinition';
import { runCallTool, type InvokeCall } from './callTool';
import {
  errorResponse,
  INVALID_PARAMS,
  INVALID_REQUEST,
  isNotification,
  isRecord,
  isRequest,
  METHOD_NOT_FOUND,
  resultResponse,
  type JsonRpcResponse,
} from './jsonRpc';
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_TITLE } from './serverInstructions';

export const SUPPORTED_VERSIONS: readonly string[] = ['2025-06-18', '2025-03-26', '2024-11-05'];
export const LATEST_VERSION = SUPPORTED_VERSIONS[0];

export function negotiateVersion(requested: unknown): string {
  return typeof requested === 'string' && SUPPORTED_VERSIONS.includes(requested) ? requested : LATEST_VERSION;
}

export interface McpHandlerOptions {
  serverVersion: string;
  invoke: InvokeCall;
}

export interface McpHandler {
  /** The response to a request, or `undefined` for a notification. */
  handle(message: unknown): Promise<JsonRpcResponse | undefined>;
}

/** The local part of the protocol, shared with the bridge so both answer `initialize` and `tools/list` alike. */
export function initializeResult(requestedVersion: unknown, serverVersion: string): unknown {
  return {
    protocolVersion: negotiateVersion(requestedVersion),
    capabilities: { tools: {} },
    serverInfo: { name: SERVER_NAME, title: SERVER_TITLE, version: serverVersion },
    instructions: SERVER_INSTRUCTIONS,
  };
}

export function toolsListResult(): unknown {
  return { tools: [callToolDefinition()] };
}

export function createMcpHandler(options: McpHandlerOptions): McpHandler {
  return {
    async handle(message: unknown): Promise<JsonRpcResponse | undefined> {
      if (isNotification(message)) {
        return undefined;
      }
      if (!isRequest(message)) {
        const id = isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null;
        return errorResponse(id, INVALID_REQUEST, 'Invalid request: expected a JSON-RPC 2.0 request or notification with a "method".');
      }
      const params = isRecord(message.params) ? message.params : {};
      switch (message.method) {
        case 'initialize':
          return resultResponse(message.id, initializeResult(params.protocolVersion, options.serverVersion));
        case 'ping':
          return resultResponse(message.id, {});
        case 'tools/list':
          return resultResponse(message.id, toolsListResult());
        case 'tools/call': {
          if (params.name !== CALL_TOOL_NAME) {
            return errorResponse(message.id, INVALID_PARAMS, `Unknown tool: ${String(params.name)}. The only tool is "${CALL_TOOL_NAME}".`);
          }
          return resultResponse(message.id, await runCallTool(options.invoke, params.arguments));
        }
        default:
          return errorResponse(message.id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
      }
    },
  };
}
