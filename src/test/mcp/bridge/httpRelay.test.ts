import * as assert from 'assert';
import * as http from 'http';
import * as net from 'net';
import type { AddressInfo } from 'net';
import { relayToWindow } from '../../../mcp/bridge/httpRelay';

async function withFakeWindow(respond: (request: http.IncomingMessage, body: string, response: http.ServerResponse) => void, run: (port: number) => Promise<void>): Promise<void> {
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => respond(request, Buffer.concat(chunks).toString('utf8'), response));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

suite('httpRelay', () => {
  test('sends the bearer token, content type and protocol version; a 200 body is returned', async () => {
    let seen: http.IncomingHttpHeaders = {};
    let seenBody = '';
    await withFakeWindow(
      (request, body, response) => {
        seen = request.headers;
        seenBody = body;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
      },
      async (port) => {
        const result = await relayToWindow({ port, token: 'secret' }, { jsonrpc: '2.0', id: 1, method: 'tools/call' }, '2025-06-18');
        assert.deepStrictEqual(result, { kind: 'ok', body: { jsonrpc: '2.0', id: 1, result: {} } });
      },
    );
    assert.strictEqual(seen.authorization, 'Bearer secret');
    assert.strictEqual(seen['content-type'], 'application/json');
    assert.strictEqual(seen['mcp-protocol-version'], '2025-06-18');
    assert.deepStrictEqual(JSON.parse(seenBody), { jsonrpc: '2.0', id: 1, method: 'tools/call' });
  });

  test('202 is ok with no body; 401 is gone; 500 is failed', async () => {
    for (const [status, expected] of [[202, 'ok'], [401, 'gone'], [403, 'gone'], [500, 'failed']] as const) {
      await withFakeWindow(
        (_request, _body, response) => {
          response.writeHead(status);
          response.end();
        },
        async (port) => {
          const result = await relayToWindow({ port, token: 't' }, {}, '2025-06-18');
          assert.strictEqual(result.kind, expected, String(status));
        },
      );
    }
  });

  test('a refused connection is gone', async () => {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const result = await relayToWindow({ port, token: 't' }, {}, '2025-06-18');
    assert.strictEqual(result.kind, 'gone');
  });
});
