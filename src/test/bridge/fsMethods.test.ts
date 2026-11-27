import * as assert from 'assert';
import type * as vscode from 'vscode';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { createFsMethods, type BoardFsPort, type FsAccess } from '../../bridge/fsMethods';
import type { BridgeResponse } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';
import { MutableGrant } from '../helpers/fakeGrant';
import { makeBoardEntry } from '../helpers/testPermissions';
import { createFakeSettings } from '../helpers/fakeSettings';

class FakeWebview implements BridgeWebview {
  readonly sent: BridgeResponse[] = [];
  private handler: ((message: unknown) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => (this.handler = undefined) };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as BridgeResponse);
    return true;
  }
  async call(method: string, params?: unknown): Promise<BridgeResponse> {
    const id = this.sent.length + 1000 + Math.floor(Math.random() * 1e6);
    this.handler?.({ channel: 'board', v: 1, id, method, params });
    for (let i = 0; i < 100; i++) {
      const found = this.sent.find((response) => response.id === id);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('no response');
  }
}

interface Call {
  method: string;
  access: FsAccess;
  args: unknown[];
}

function recordingPort(calls: Call[]): BoardFsPort {
  const record = (method: string, access: FsAccess, ...args: unknown[]) => calls.push({ method, access, args });
  return {
    info: async (access) => (record('info', access), { scope: access.scope, canWrite: access.canWrite, multiRoot: false, folders: [] }),
    stat: async (access, path) => (record('stat', access, path), path === 'missing' ? undefined : { type: 'file', size: 1, mtime: 2 }),
    readDirectory: async (access, path) => (record('readDirectory', access, path), [{ name: 'a', type: 'file' }]),
    findFiles: async (access, params) => (record('findFiles', access, params), { files: ['a'], truncated: false }),
    readText: async (access, path, maxBytes) => (record('readText', access, path, maxBytes), 'text'),
    writeText: async (access, path, text, createParents) => (record('writeText', access, path, text, createParents), { size: 4 }),
    watch: async (access, pattern, base) => (record('watch', access, pattern, base), 'w1'),
    unwatch: (watchId) => void record('unwatch', { scope: 'board', canWrite: false }, watchId),
    openInEditor: async (access, path, options) => void record('openInEditor', access, path, options),
  };
}

suite('fs bridge methods', () => {
  let webview: FakeWebview;
  let grants: MutableGrant;
  let calls: Call[];
  const log = { info: () => undefined, warn: () => undefined };

  const setupBridge = (withFs = true) => {
    webview = new FakeWebview();
    grants = new MutableGrant('workspace', false);
    calls = [];
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    new BoardBridge(webview, makeBoardEntry('b'), withFs ? [...BRIDGE_METHODS, ...createFsMethods(recordingPort(calls))] : BRIDGE_METHODS, services, log);
  };

  setup(() => setupBridge());

  test('result shapes', async () => {
    assert.deepStrictEqual((await webview.call('fs.info')).result, { scope: 'workspace', canWrite: false, multiRoot: false, folders: [] });
    assert.deepStrictEqual((await webview.call('fs.stat', { path: 'a' })).result, { found: true, stat: { type: 'file', size: 1, mtime: 2 } });
    assert.deepStrictEqual((await webview.call('fs.stat', { path: 'missing' })).result, { found: false });
    assert.deepStrictEqual((await webview.call('fs.readDirectory', { path: '.' })).result, { entries: [{ name: 'a', type: 'file' }] });
    assert.deepStrictEqual((await webview.call('fs.findFiles', { pattern: '**/*.md', base: 'doc', exclude: [], maxResults: 5 })).result, { files: ['a'], truncated: false });
    assert.deepStrictEqual((await webview.call('fs.readText', { path: 'a', maxBytes: 10 })).result, { text: 'text' });
    assert.deepStrictEqual((await webview.call('fs.watch', { pattern: '*.md', base: 'doc' })).result, { watchId: 'w1' });
    assert.deepStrictEqual((await webview.call('fs.unwatch', { watchId: 'w1' })).result, {});
    assert.deepStrictEqual(calls.find((call) => call.method === 'findFiles')?.args, [{ pattern: '**/*.md', base: 'doc', exclude: [], maxResults: 5 }]);
    assert.deepStrictEqual(calls.find((call) => call.method === 'readText')?.args, ['a', 10]);
  });

  test('parameter validation', async () => {
    const bad: [string, unknown][] = [
      ['fs.stat', {}],
      ['fs.stat', { path: 5 }],
      ['fs.stat', []],
      ['fs.readDirectory', { path: null }],
      ['fs.readText', { path: 'a', maxBytes: 0 }],
      ['fs.readText', { path: 'a', maxBytes: 1.5 }],
      ['fs.findFiles', {}],
      ['fs.findFiles', { pattern: '' }],
      ['fs.findFiles', { pattern: 'x'.repeat(513) }],
      ['fs.findFiles', { pattern: 'a\\b' }],
      ['fs.findFiles', { pattern: '/abs' }],
      ['fs.findFiles', { pattern: '../x' }],
      ['fs.findFiles', { pattern: '*', maxResults: 0 }],
      ['fs.findFiles', { pattern: '*', maxResults: 5001 }],
      ['fs.findFiles', { pattern: '*', exclude: 'x' }],
      ['fs.findFiles', { pattern: '*', exclude: [1] }],
      ['fs.findFiles', { pattern: '*', base: 3 }],
      ['fs.watch', { pattern: 5 }],
      ['fs.watch', { pattern: '*', base: [] }],
      ['fs.unwatch', {}],
      ['fs.openInEditor', {}],
      ['fs.openInEditor', { path: 'a', beside: 'yes' }],
      ['fs.openInEditor', { path: 'a', preview: 1 }],
    ];
    for (const [method, params] of bad) {
      assert.strictEqual((await webview.call(method, params)).error?.code, 'invalid-params', `${method} ${JSON.stringify(params)}`);
    }
    assert.strictEqual(calls.length, 0, 'the port is never reached with invalid params');
  });

  test('requires: writes need fs.write, reads are allowed; the scope comes from the live grant', async () => {
    const refused = await webview.call('fs.writeText', { path: 'a', text: 'x' });
    assert.strictEqual(refused.error?.code, 'permission-denied');
    assert.strictEqual(calls.length, 0);
    assert.strictEqual((await webview.call('fs.readText', { path: 'a' })).result !== undefined, true);
    assert.deepStrictEqual(calls[0].access, { scope: 'workspace', canWrite: false });

    grants.set('full', true);
    assert.deepStrictEqual((await webview.call('fs.writeText', { path: 'a', text: 'abcd', createParents: true })).result, { size: 4 });
    assert.deepStrictEqual(calls[1], { method: 'writeText', access: { scope: 'full', canWrite: true }, args: ['a', 'abcd', true] });

    grants.set(false);
    assert.strictEqual((await webview.call('fs.readText', { path: 'a' })).error?.code, 'permission-denied');
    assert.strictEqual((await webview.call('fs.info')).error?.code, 'permission-denied');
  });

  test('openInEditor: needs only fs.read, passes normalised options to the port', async () => {
    assert.deepStrictEqual((await webview.call('fs.openInEditor', { path: 'a/b.md', beside: true })).result, {});
    assert.deepStrictEqual(calls[0], {
      method: 'openInEditor',
      access: { scope: 'workspace', canWrite: false },
      args: ['a/b.md', { beside: true, preview: false }],
    });
    grants.set(false);
    assert.strictEqual((await webview.call('fs.openInEditor', { path: 'a' })).error?.code, 'permission-denied');
  });

  test('writeText parameter types', async () => {
    grants.set('workspace', true);
    assert.strictEqual((await webview.call('fs.writeText', { path: 'a', text: 5 })).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('fs.writeText', { path: 'a', text: 'x', createParents: 'yes' })).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('fs.writeText', { text: 'x' })).error?.code, 'invalid-params');
    assert.deepStrictEqual((await webview.call('fs.writeText', { path: 'a', text: 'x' })).result, { size: 4 });
    assert.strictEqual(calls[0].args[2], false);
  });

  test('unknown-method when the methods were not added', async () => {
    setupBridge(false);
    assert.strictEqual((await webview.call('fs.readText', { path: 'a' })).error?.code, 'unknown-method');
  });
});
