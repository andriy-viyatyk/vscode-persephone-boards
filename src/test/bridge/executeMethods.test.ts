import * as assert from 'assert';
import type * as vscode from 'vscode';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { createExecuteMethods, type BoardExecutePort } from '../../bridge/executeMethods';
import type { BridgeResponse } from '../../bridge/protocol';
import type { RunRequest } from '../../execute/executeRequest';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeMemento } from '../helpers/fakeMemento';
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

suite('execute bridge methods', () => {
  let webview: FakeWebview;
  let grants: MutableGrant;
  let runs: RunRequest[];
  let cancelled: string[];
  let pageStarts: number;
  const log = { info: () => undefined, warn: () => undefined };
  const port: BoardExecutePort = {
    info: () => ({
      platform: 'linux',
      shell: '/bin/sh',
      hasWorkspace: false,
      multiRoot: false,
      folders: [],
      defaultTimeoutMs: 1,
      maxTimeoutMs: 2,
      maxOutputBytes: 3,
      maxConcurrent: 4,
    }),
    run: async (request) => {
      runs.push(request);
      return { pid: 42 };
    },
    cancel: (id) => {
      cancelled.push(id);
      return id === 'known';
    },
  };

  const setupBridge = (withExecute = true, entry = makeBoardEntry('b')) => {
    webview = new FakeWebview();
    grants = new MutableGrant(false, false, true);
    runs = [];
    cancelled = [];
    pageStarts = 0;
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    new BoardBridge(
      webview,
      entry,
      withExecute ? [...BRIDGE_METHODS, ...createExecuteMethods(port, { platform: 'linux' })] : BRIDGE_METHODS,
      services,
      log,
      { onPageStart: () => void pageStarts++ },
    );
  };

  setup(() => setupBridge());

  test('result shapes and the parsed request reaches the port', async () => {
    const info = await webview.call('execute.info');
    assert.strictEqual((info.result as { platform: string }).platform, 'linux');
    const response = await webview.call('execute.run', { id: 'r1', kind: 'program', command: 'git', args: ['status'], timeoutMs: 500 });
    assert.deepStrictEqual(response.result, { pid: 42 });
    assert.strictEqual(runs.length, 1);
    assert.strictEqual(runs[0].command, 'git');
    assert.deepStrictEqual(runs[0].args, ['status']);
    assert.strictEqual(runs[0].timeoutMs, 500);
    assert.deepStrictEqual((await webview.call('execute.cancel', { id: 'known' })).result, { cancelled: true });
    assert.deepStrictEqual((await webview.call('execute.cancel', { id: 'other' })).result, { cancelled: false });
  });

  test('run and info are refused without the grant; cancel still works after a revoke', async () => {
    grants.set(false, false, false);
    for (const [method, params] of [
      ['execute.info', {}],
      ['execute.run', { id: 'r1', kind: 'program', command: 'git' }],
    ] as const) {
      const response = await webview.call(method, params);
      assert.strictEqual(response.error?.code, 'permission-denied', method);
      assert.match(response.error?.message ?? '', /execute/);
    }
    assert.strictEqual(runs.length, 0);
    assert.deepStrictEqual((await webview.call('execute.cancel', { id: 'known' })).result, { cancelled: true });
    assert.deepStrictEqual(cancelled, ['known']);
  });

  test('params errors are invalid-params and never reach the port', async () => {
    for (const params of [undefined, [], { id: 'r1' }, { id: 'r1', kind: 'program', command: 'git', shell: true, args: ['x'] }, { id: 'r1', kind: 'node', script: 'x.js', env: { NODE_OPTIONS: '1' } }]) {
      assert.strictEqual((await webview.call('execute.run', params)).error?.code, 'invalid-params', JSON.stringify(params));
    }
    assert.strictEqual((await webview.call('execute.cancel', {})).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('execute.cancel', { id: 5 })).error?.code, 'invalid-params');
    assert.strictEqual(runs.length, 0);
  });

  test('unknown-method when the methods are not added', async () => {
    setupBridge(false);
    assert.strictEqual((await webview.call('execute.run', { id: 'r1', kind: 'program', command: 'git' })).error?.code, 'unknown-method');
  });

  test('hello calls onPageStart synchronously', async () => {
    assert.strictEqual(pageStarts, 0);
    await webview.call('hello', {});
    assert.strictEqual(pageStarts, 1);
  });
});
