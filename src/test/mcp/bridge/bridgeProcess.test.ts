/* eslint-disable @typescript-eslint/no-explicit-any -- JSON-RPC messages are untyped in these tests */
import * as assert from 'assert';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';

const BUNDLE = path.resolve(__dirname, '../../../../dist/mcp/persephone-vscode-mcp.js');

suite('bridge process (smoke)', () => {
  test('the bundle has no vscode, ai-vision or adapter code', () => {
    const text = fs.readFileSync(BUNDLE, 'utf8');
    assert.ok(!/require\(["']vscode["']\)/.test(text));
    assert.ok(!text.includes('ai-vision'));
    assert.ok(!text.includes('createCallAdapter'));
  });

  test('runs under Electron-as-node: initialize, tools/list, tools/call through a fake window, JSON-only stdout, exits when stdin ends', async function () {
    this.timeout(30000);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-home-'));
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-ws-'));
    const requests: any[] = [];
    const window = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        requests.push({ auth: request.headers.authorization, body });
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'from window' }] } }));
      });
    });
    await new Promise<void>((resolve) => window.listen(0, '127.0.0.1', resolve));
    const port = (window.address() as AddressInfo).port;
    const registry = path.join(home, '.persephone-vscode', 'windows');
    fs.mkdirSync(registry, { recursive: true });
    fs.writeFileSync(path.join(registry, `${process.pid}.json`), JSON.stringify({ port, token: 'tok', pid: process.pid, workspaceFolders: [workspace] }));

    const child = spawn(process.execPath, [BUNDLE], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', HOME: home, USERPROFILE: home, PERSEPHONE_VSCODE_WORKSPACE: workspace },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const lines = (): string[] => stdout.split('\n').filter((line) => line !== '');
    const waitForLines = async (count: number): Promise<void> => {
      for (let i = 0; i < 300 && lines().length < count; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } })}\n`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'call', arguments: { path: '' } } })}\n`);
      await waitForLines(3);
      const replies = lines().map((line) => JSON.parse(line));
      assert.strictEqual(replies.length, 3, stderr);
      assert.strictEqual(replies[0].result.serverInfo.name, 'persephone-vscode');
      assert.strictEqual(replies[1].result.tools[0].name, 'call');
      assert.strictEqual(replies[2].result.content[0].text, 'from window');
      assert.strictEqual(requests[0].auth, 'Bearer tok');
      assert.ok(stderr.includes('using window pid'), stderr);
    } finally {
      child.stdin.end();
    }
    assert.strictEqual(await exited, 0);
    window.closeAllConnections();
    await new Promise<void>((resolve) => window.close(() => resolve()));
  });
});
