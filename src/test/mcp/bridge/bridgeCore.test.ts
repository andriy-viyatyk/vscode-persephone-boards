/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-RPC messages are untyped in these tests */
import * as assert from 'assert';
import { createBridge } from '../../../mcp/bridge/bridgeCore';
import type { Relay, RelayResult } from '../../../mcp/bridge/httpRelay';
import type { LiveWindow } from '../../../mcp/bridge/windowSelection';
import { CALL_INPUT_SCHEMA } from '../../../mcp/callToolDefinition';

const win = (pid: number, folders: string[], extra: Partial<LiveWindow> = {}): LiveWindow => ({ port: 1000 + pid, token: `t${pid}`, pid, workspaceFolders: folders, mtimeMs: pid, ...extra });

function setup(options: { windows?: () => LiveWindow[]; relayResults?: RelayResult[]; cwd?: string; rootsTimeoutMs?: number } = {}) {
  const sent: any[] = [];
  const logs: string[] = [];
  const relayed: Array<{ window: { port: number; token: string }; request: any; version: string }> = [];
  let registryReads = 0;
  const results = [...(options.relayResults ?? [])];
  const relay: Relay = async (window, request, version) => {
    relayed.push({ window, request: request as any, version });
    return results.shift() ?? { kind: 'ok', body: { jsonrpc: '2.0', id: (request as any).id, result: { content: [{ type: 'text', text: 'done' }] } } };
  };
  const bridge = createBridge({
    readRegistry: () => {
      registryReads++;
      return (options.windows ?? (() => [win(1, ['/work/a'])]))();
    },
    relay,
    send: (message) => sent.push(message),
    log: (message) => logs.push(message),
    cwd: options.cwd ?? '/work/a/src',
    platform: 'linux',
    serverVersion: '1.2.3',
    rootsTimeoutMs: options.rootsTimeoutMs ?? 30,
  });
  return { bridge, sent, logs, relayed, reads: () => registryReads };
}

const call = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'call', arguments: { path: '' } } });

suite('bridgeCore', () => {
  test('initialize, ping and tools/list are answered locally with no registry read', async () => {
    const { bridge, sent, reads } = setup();
    await bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    await bridge.handle({ jsonrpc: '2.0', id: 2, method: 'ping' });
    await bridge.handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    assert.strictEqual(reads(), 0);
    assert.strictEqual(sent[0].result.protocolVersion, '2025-03-26');
    assert.strictEqual(sent[0].result.serverInfo.name, 'persephone-vscode');
    assert.strictEqual(sent[0].result.serverInfo.version, '1.2.3');
    assert.deepStrictEqual(sent[1].result, {});
    assert.deepStrictEqual(sent[2].result.tools[0].inputSchema, CALL_INPUT_SCHEMA);
    await bridge.handle({ jsonrpc: '2.0', id: 4, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    assert.strictEqual(sent[3].result.protocolVersion, '2025-06-18');
  });

  test('tools/call selects lazily once, caches, relays unchanged with the negotiated version, and logs the choice to stderr only', async () => {
    const { bridge, sent, relayed, logs, reads } = setup();
    await bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    await bridge.handle(call(7));
    await bridge.handle(call(8));
    assert.strictEqual(relayed.length, 2);
    assert.deepStrictEqual(relayed[0].request, call(7));
    assert.strictEqual(relayed[0].version, '2025-03-26');
    assert.strictEqual(sent[1].id, 7);
    assert.strictEqual(sent[2].result.content[0].text, 'done');
    assert.strictEqual(reads(), 2, 'one read per call: the first selects, the second checks the cached window is unchanged');
    assert.strictEqual(logs.filter((line) => line.includes('using window pid 1')).length, 1);
    assert.ok(logs[0].includes('selected by cwd'));
    for (const message of sent) {
      assert.ok(!JSON.stringify(message).includes('using window'));
    }
  });

  test('roots are asked only when declared and only when cwd found nothing', async () => {
    const windows = () => [win(1, ['/a']), win(2, ['/b'])];
    const none = setup({ windows, cwd: '/elsewhere' });
    await none.bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: {} } });
    await none.bridge.handle(call(2));
    assert.ok(!none.sent.some((message) => message.method === 'roots/list'));
    assert.ok(none.sent.at(-1).result.isError, 'two windows and no match: an error result');

    const withRoots = setup({ windows, cwd: '/elsewhere' });
    await withRoots.bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
    const pending = withRoots.bridge.handle(call(2));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const request = withRoots.sent.find((message) => message.method === 'roots/list');
    assert.ok(request);
    await withRoots.bridge.handle({ jsonrpc: '2.0', id: request.id, result: { roots: [{ uri: 'file:///b/x' }] } });
    await pending;
    assert.strictEqual(withRoots.relayed[0].window.port, 1002);

    const cwdMatch = setup({ windows, cwd: '/a/src' });
    await cwdMatch.bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
    await cwdMatch.bridge.handle(call(2));
    assert.ok(!cwdMatch.sent.some((message) => message.method === 'roots/list'));
  });

  test('a roots timeout falls through to the next tier', async () => {
    const { bridge, sent, relayed } = setup({ windows: () => [win(1, ['/a'])], cwd: '/elsewhere' });
    await bridge.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { capabilities: { roots: {} } } });
    await bridge.handle(call(2));
    assert.ok(sent.some((message) => message.method === 'roots/list'));
    assert.strictEqual(relayed.length, 1, 'the only window is used');
  });

  test('a gone window re-reads the registry and retries once with the new port and token', async () => {
    let windows = [win(1, ['/work/a'])];
    const { bridge, relayed, sent } = setup({ windows: () => windows, relayResults: [{ kind: 'gone', message: 'refused' }] });
    windows = [win(1, ['/work/a'], { port: 2222, token: 'new' })];
    await bridge.handle(call(5));
    assert.strictEqual(relayed.length, 2);
    assert.strictEqual(relayed[1].window.port, 2222);
    assert.strictEqual(relayed[1].window.token, 'new');
    assert.strictEqual(sent.at(-1).id, 5);
    assert.ok(!sent.at(-1).result.isError);
  });

  test('a failure after the window may have received the call is not retried', async () => {
    const { bridge, relayed, sent } = setup({ relayResults: [{ kind: 'failed', message: 'reset' }] });
    await bridge.handle(call(5));
    assert.strictEqual(relayed.length, 1);
    assert.strictEqual(sent.at(-1).result.isError, true);
  });

  test('no window gives an isError result that says how to enable MCP', async () => {
    const { bridge, sent } = setup({ windows: () => [] });
    await bridge.handle(call(5));
    assert.strictEqual(sent[0].result.isError, true);
    assert.ok(sent[0].result.content[0].text.includes('Set up MCP for Agents'));
  });

  test('notifications produce no output, an unknown method is -32601, and every line is valid single-line JSON', async () => {
    const { bridge, sent } = setup();
    await bridge.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await bridge.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
    assert.strictEqual(sent.length, 0);
    await bridge.handle({ jsonrpc: '2.0', id: 9, method: 'resources/list' });
    assert.strictEqual(sent[0].error.code, -32601);
    for (const message of sent) {
      const line = JSON.stringify(message);
      assert.ok(!line.includes('\n'));
      assert.deepStrictEqual(JSON.parse(line), message);
    }
  });
});
