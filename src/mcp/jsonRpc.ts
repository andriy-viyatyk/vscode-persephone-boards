// One job: JSON-RPC 2.0 shapes for the MCP subset. Pure, no `vscode` import (the bridge bundles it).

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: string | number;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcError;
}

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A message with a `method` and an `id`. */
export function isRequest(value: unknown): value is JsonRpcRequest {
  return isRecord(value) && typeof value.method === 'string' && (typeof value.id === 'string' || typeof value.id === 'number');
}

/** A message with a `method` and no `id`. */
export function isNotification(value: unknown): value is JsonRpcNotification {
  return isRecord(value) && typeof value.method === 'string' && value.id === undefined;
}

/** A message without a `method` that carries a `result` or an `error` (the answer to a server request). */
export function isResponse(value: unknown): value is JsonRpcResponse {
  return isRecord(value) && value.method === undefined && (value.result !== undefined || value.error !== undefined) && value.id !== undefined;
}

export function resultResponse(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

export function errorResponse(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}
