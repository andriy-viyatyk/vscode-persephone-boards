// One job: POST one JSON-RPC request to a window's MCP server and classify the outcome. No request timeout: a
// long call (`waitForTurn`, `tasks.run`) can keep the response pending; the client's own tool timeout is the limit.
import * as http from 'http';
import type { WindowEntry } from '../windowEntry';

export type RelayResult =
  /** `body` is the JSON object of a 200 answer, or `undefined` for 202. */
  | { kind: 'ok'; body?: unknown }
  /** Nothing was sent to a live window (refused connection) or the window no longer accepts this token: re-select and retry. */
  | { kind: 'gone'; message: string }
  /** The request may have been received: report, never retry. */
  | { kind: 'failed'; message: string };

export type Relay = (window: Pick<WindowEntry, 'port' | 'token'>, request: unknown, protocolVersion: string) => Promise<RelayResult>;

const GONE_STATUSES = new Set([401, 403, 404]);

export const relayToWindow: Relay = (window, request, protocolVersion) =>
  new Promise((resolve) => {
    const payload = Buffer.from(JSON.stringify(request), 'utf8');
    const req = http.request(
      {
        host: '127.0.0.1',
        port: window.port,
        path: '/mcp',
        method: 'POST',
        agent: false,
        headers: {
          Authorization: `Bearer ${window.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': protocolVersion,
          'Content-Length': payload.length,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', (error) => resolve({ kind: 'failed', message: `the window closed the connection: ${error.message}` }));
        response.on('aborted', () => resolve({ kind: 'failed', message: 'the window closed the connection before it answered' }));
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          const text = Buffer.concat(chunks).toString('utf8');
          if (status === 202) {
            resolve({ kind: 'ok' });
            return;
          }
          if (GONE_STATUSES.has(status)) {
            resolve({ kind: 'gone', message: `the window answered HTTP ${status}` });
            return;
          }
          if (status !== 200) {
            resolve({ kind: 'failed', message: `the window answered HTTP ${status}` });
            return;
          }
          try {
            resolve({ kind: 'ok', body: JSON.parse(text) });
          } catch {
            resolve({ kind: 'failed', message: 'the window sent an answer that is not JSON' });
          }
        });
      },
    );
    req.on('error', (error: NodeJS.ErrnoException) => {
      resolve(error.code === 'ECONNREFUSED' ? { kind: 'gone', message: 'the window refused the connection' } : { kind: 'failed', message: `the connection failed: ${error.message}` });
    });
    req.end(payload);
  });
