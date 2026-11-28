/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-RPC results are untyped in these tests */
import * as assert from 'assert';
import type { CallOutcome } from '../../agent/callAdapter';
import { CALL_INPUT_SCHEMA } from '../../mcp/callToolDefinition';
import { createMcpHandler } from '../../mcp/mcpProtocol';

function setup(outcome: CallOutcome = { blocks: ['hello'], images: [], isError: false }) {
  const calls: unknown[] = [];
  const handler = createMcpHandler({
    serverVersion: '9.9.9',
    invoke: async (raw) => {
      calls.push(raw);
      return outcome;
    },
  });
  return { handler, calls };
}

suite('mcpProtocol', () => {
  test('initialize echoes a supported version and answers the latest for an unknown one', async () => {
    const { handler } = setup();
    for (const version of ['2025-06-18', '2025-03-26', '2024-11-05']) {
      const response: any = await handler.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version } });
      assert.strictEqual(response.result.protocolVersion, version);
    }
    const unknown: any = await handler.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    assert.strictEqual(unknown.result.protocolVersion, '2025-06-18');
    assert.strictEqual(unknown.id, 2);
  });

  test('initialize carries the server name, version, instructions and the tools capability', async () => {
    const { handler } = setup();
    const response: any = await handler.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.strictEqual(response.result.serverInfo.name, 'persephone-vscode');
    assert.strictEqual(response.result.serverInfo.version, '9.9.9');
    assert.ok(response.result.capabilities.tools);
    assert.ok(response.result.instructions.length > 0);
  });

  test('instructions say this is VS Code and name the boards guides', async () => {
    const { handler } = setup();
    const response: any = await handler.handle({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    const text: string = response.result.instructions;
    for (const needle of ['persephone-vscode', 'not the Persephone app', 'guides["boards"]', 'guides["boards-api"]']) {
      assert.ok(text.includes(needle), needle);
    }
  });

  test('ping is {} and a notification yields undefined', async () => {
    const { handler } = setup();
    const ping: any = await handler.handle({ jsonrpc: '2.0', id: 3, method: 'ping' });
    assert.deepStrictEqual(ping.result, {});
    assert.strictEqual(await handler.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  });

  test('tools/list has exactly one tool, call, with the shared schema', async () => {
    const { handler } = setup();
    const response: any = await handler.handle({ jsonrpc: '2.0', id: 4, method: 'tools/list' });
    assert.strictEqual(response.result.tools.length, 1);
    assert.strictEqual(response.result.tools[0].name, 'call');
    assert.deepStrictEqual(response.result.tools[0].inputSchema, CALL_INPUT_SCHEMA);
  });

  test('tools/call maps text, images and isError, and passes the arguments through', async () => {
    const { handler, calls } = setup({ blocks: ['one', 'two'], images: [{ bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }], isError: true });
    const response: any = await handler.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'call', arguments: { path: 'a.b' } } });
    assert.deepStrictEqual(calls, [{ path: 'a.b' }]);
    assert.deepStrictEqual(response.result.content, [
      { type: 'image', data: Buffer.from([1, 2, 3]).toString('base64'), mimeType: 'image/png' },
      { type: 'text', text: 'one' },
      { type: 'text', text: 'two' },
    ]);
    assert.strictEqual(response.result.isError, true);
  });

  test('a missing arguments object is {}', async () => {
    const { handler, calls } = setup();
    await handler.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'call' } });
    assert.deepStrictEqual(calls, [{}]);
  });

  test('unknown tool is -32602, unknown method -32601, no method -32600', async () => {
    const { handler } = setup();
    const tool: any = await handler.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nope' } });
    assert.strictEqual(tool.error.code, -32602);
    const method: any = await handler.handle({ jsonrpc: '2.0', id: 8, method: 'resources/list' });
    assert.strictEqual(method.error.code, -32601);
    const bare: any = await handler.handle({ jsonrpc: '2.0', id: 9 });
    assert.strictEqual(bare.error.code, -32600);
  });
});
