// One job: the HTTP face of the MCP server on Node `http`: body cap, JSON parsing, status mapping. Localhost only.
// The token never reaches a log or a response. No `vscode` import.
import * as http from 'http';
import type { AddressInfo } from 'net';
import { checkRequest } from './httpAuth';
import { errorResponse, INVALID_REQUEST, isRecord, PARSE_ERROR } from './jsonRpc';
import type { McpHandler } from './mcpProtocol';

export const MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface McpHttpServer {
  port: number;
  /** The address the server is bound to (always 127.0.0.1). */
  address: string;
  close(): Promise<void>;
}

function send(response: http.ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (body === undefined) {
    response.writeHead(status, headers);
    response.end();
    return;
  }
  const isText = typeof body === 'string';
  response.writeHead(status, { 'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json', ...headers });
  response.end(isText ? body : JSON.stringify(body));
}

function readBody(request: http.IncomingMessage, limit: number): Promise<Buffer | 'too-large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let exceeded = false;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        exceeded = true;
        chunks.length = 0;
        return;
      }
      if (!exceeded) {
        chunks.push(chunk);
      }
    });
    request.on('end', () => resolve(exceeded ? 'too-large' : Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

export function startMcpHttpServer(options: { handler: McpHandler; token: string; maxBodyBytes?: number }): Promise<McpHttpServer> {
  const limit = options.maxBodyBytes ?? MAX_BODY_BYTES;
  let port = 0;
  const server = http.createServer((request, response) => {
    void (async () => {
      const auth = checkRequest({ method: request.method ?? '', url: request.url ?? '', headers: request.headers }, { token: options.token, port });
      if (!auth.ok) {
        request.resume();
        send(response, auth.status, auth.message, auth.headers);
        return;
      }
      const body = await readBody(request, limit);
      if (body === 'too-large') {
        send(response, 413, 'Request body too large.');
        return;
      }
      let message: unknown;
      try {
        message = JSON.parse(body.toString('utf8'));
      } catch {
        send(response, 400, errorResponse(null, PARSE_ERROR, 'Parse error: the body is not valid JSON.'));
        return;
      }
      if (!isRecord(message)) {
        send(response, 400, errorResponse(null, INVALID_REQUEST, 'Invalid request: batches and non-objects are not supported.'));
        return;
      }
      const answer = await options.handler.handle(message);
      if (answer === undefined) {
        send(response, 202);
        return;
      }
      send(response, 200, answer);
    })().catch(() => {
      if (!response.headersSent) {
        send(response, 500, 'Internal error.');
      } else {
        response.end();
      }
    });
  });
  // A confirmation can keep a response pending for minutes: no server-side timeouts on a waiting request.
  server.requestTimeout = 0;
  server.timeout = 0;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const bound = server.address() as AddressInfo;
      port = bound.port;
      resolve({
        port,
        address: bound.address,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
