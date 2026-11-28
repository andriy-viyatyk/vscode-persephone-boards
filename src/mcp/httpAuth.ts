// One job: decide whether an HTTP request to the MCP endpoint may proceed (Host, Origin, path, bearer token, method,
// protocol version). Pure; the first failing rule answers. No `vscode` import.
import { timingSafeEqual } from 'crypto';
import { SUPPORTED_VERSIONS } from './mcpProtocol';

export const MCP_PATH = '/mcp';

export interface AuthRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
}

export type AuthResult = { ok: true } | { ok: false; status: number; message: string; headers?: Record<string, string> };

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

function tokenMatches(supplied: string, expected: string): boolean {
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function checkRequest(request: AuthRequest, server: { token: string; port: number }): AuthResult {
  const host = single(request.headers.host)?.toLowerCase();
  if (host !== `127.0.0.1:${server.port}` && host !== `localhost:${server.port}`) {
    return { ok: false, status: 403, message: 'Forbidden host.' };
  }
  const origin = single(request.headers.origin);
  if (origin !== undefined) {
    let hostname: string | undefined;
    try {
      hostname = new URL(origin).hostname.toLowerCase();
    } catch {
      hostname = undefined;
    }
    if (hostname === undefined || !isLoopbackHostname(hostname)) {
      return { ok: false, status: 403, message: 'Forbidden origin.' };
    }
  }
  const pathname = request.url.split('?')[0];
  if (pathname !== MCP_PATH) {
    return { ok: false, status: 404, message: 'Not found.' };
  }
  const authorization = single(request.headers.authorization) ?? '';
  const match = /^Bearer (.+)$/i.exec(authorization);
  if (!match || !tokenMatches(match[1], server.token)) {
    return { ok: false, status: 401, message: 'Unauthorized.', headers: { 'WWW-Authenticate': 'Bearer' } };
  }
  if (request.method !== 'POST') {
    return { ok: false, status: 405, message: 'Method not allowed.', headers: { Allow: 'POST' } };
  }
  const version = single(request.headers['mcp-protocol-version']);
  if (version !== undefined && !SUPPORTED_VERSIONS.includes(version)) {
    return { ok: false, status: 400, message: `Unsupported MCP-Protocol-Version: ${version}.` };
  }
  return { ok: true };
}
