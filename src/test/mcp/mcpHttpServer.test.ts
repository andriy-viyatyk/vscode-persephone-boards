/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-RPC results are untyped in these tests */
import * as assert from 'assert';
import * as http from 'http';
import * as net from 'net';
import { createMcpHandler } from '../../mcp/mcpProtocol';
import { startMcpHttpServer, type McpHttpServer } from '../../mcp/mcpHttpServer';

const TOKEN = 'b'.repeat(64);

function post(port: number, body: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/mcp', method: 'POST', agent: false, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...headers } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

async function withServer(run: (server: McpHttpServer) => Promise<void>, options: { maxBodyBytes?: number; invoke?: () => Promise<any> } = {}): Promise<void> {
  const handler = createMcpHandler({ serverVersion: '1', invoke: options.invoke ?? (async () => ({ blocks: ['ok'], images: [], isError: false })) });
  const server = await startMcpHttpServer({ handler, token: TOKEN, maxBodyBytes: options.maxBodyBytes });
  try {
    await run(server);
  } finally {
    await server.close();
  }
}

suite('mcpHttpServer', () => {
  test('initialize round trip over a real socket, bound to 127.0.0.1', async () => {
    await withServer(async (server) => {
      assert.strictEqual(server.address, '127.0.0.1');
      const answer = await post(server.port, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }));
      assert.strictEqual(answer.status, 200);
      assert.strictEqual(JSON.parse(answer.text).result.serverInfo.name, 'persephone-vscode');
    });
  });

  test('a notification gets 202 and an empty body', async () => {
    await withServer(async (server) => {
      const answer = await post(server.port, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
      assert.strictEqual(answer.status, 202);
      assert.strictEqual(answer.text, '');
    });
  });

  test('GET is 405, invalid JSON and an array body are 400, no token is 401', async () => {
    await withServer(async (server) => {
      const get = await new Promise<number>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.port, path: '/mcp', agent: false, headers: { Authorization: `Bearer ${TOKEN}` } }, (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        }).on('error', reject);
      });
      assert.strictEqual(get, 405);
      const invalid = await post(server.port, '{nope');
      assert.strictEqual(invalid.status, 400);
      assert.strictEqual(JSON.parse(invalid.text).error.code, -32700);
      const array = await post(server.port, '[]');
      assert.strictEqual(array.status, 400);
      assert.strictEqual(JSON.parse(array.text).error.code, -32600);
      const anonymous = await post(server.port, '{}', { Authorization: 'Bearer nope' });
      assert.strictEqual(anonymous.status, 401);
    });
  });

  test('a body over the cap is 413', async () => {
    await withServer(
      async (server) => {
        const answer = await post(server.port, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(2000) } }));
        assert.strictEqual(answer.status, 413);
      },
      { maxBodyBytes: 500 },
    );
  });

  test('a slow tool call is not dropped by a server timeout', async () => {
    await withServer(
      async (server) => {
        const answer = await post(server.port, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: {} } }));
        assert.strictEqual(answer.status, 200);
        assert.strictEqual(JSON.parse(answer.text).result.content[0].text, 'slow');
      },
      { invoke: () => new Promise((resolve) => setTimeout(() => resolve({ blocks: ['slow'], images: [], isError: false }), 300)) },
    );
  });

  test('close() frees the port', async () => {
    const handler = createMcpHandler({ serverVersion: '1', invoke: async () => ({ blocks: [], images: [], isError: false }) });
    const server = await startMcpHttpServer({ handler, token: TOKEN });
    await server.close();
    const refused = await new Promise<boolean>((resolve) => {
      const socket = net.connect(server.port, '127.0.0.1');
      socket.on('connect', () => {
        socket.destroy();
        resolve(false);
      });
      socket.on('error', () => resolve(true));
    });
    assert.ok(refused);
  });
});
