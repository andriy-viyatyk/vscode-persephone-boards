import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeMethod, type BridgeServices } from '../../bridge/bridgeMethods';
import type { BridgeResponse } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';

class FakeWebview implements BridgeWebview {
  readonly sent: BridgeResponse[] = [];
  listeners = 0;
  private handler: ((message: unknown) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.listeners++;
    this.handler = listener as (message: unknown) => void;
    return {
      dispose: () => {
        this.listeners--;
        this.handler = undefined;
      },
    };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as BridgeResponse);
    return true;
  }
  receive(message: unknown): void {
    this.handler?.(message);
  }
  async settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

function makeEntry(id: string, permissions: unknown = {}): BoardEntry {
  return {
    key: `/boards/${id}`,
    id,
    folder: { fsPath: `/boards/${id}` } as vscode.Uri,
    source: 'folders',
    status: 'ok',
    name: id,
    manifest: parseBoardManifest({ schemaVersion: 1, name: id, permissions }),
    issues: [],
    hasEntryHtml: true,
  };
}

const request = (id: number, method: string, params?: unknown) => ({ channel: 'board', v: 1, id, method, params });

suite('BoardBridge dispatcher', () => {
  const warnings: string[] = [];
  const log = { info: () => undefined, warn: (message: string) => warnings.push(message) };
  let services: BridgeServices;
  let webview: FakeWebview;

  setup(() => {
    warnings.length = 0;
    services = { state: new BoardStateStore(new FakeMemento()), themeKind: () => 'light' };
    webview = new FakeWebview();
  });

  const bridge = (methods: readonly BridgeMethod[] = BRIDGE_METHODS, entry = makeEntry('b')) =>
    new BoardBridge(webview, entry, methods, services, log);

  test('hello returns version, features and theme kind', async () => {
    bridge();
    webview.receive(request(1, 'hello', { clientVersion: '0.2.0' }));
    await webview.settle();
    assert.deepStrictEqual(webview.sent, [{ channel: 'board', v: 1, id: 1, result: { version: '0.2.0', features: ['state', 'theme'], themeKind: 'light' } }]);
  });

  test('exactly one response per request, state round trip', async () => {
    bridge();
    webview.receive(request(1, 'state.set', { key: 'k', value: { a: 1 } }));
    webview.receive(request(2, 'state.get', { key: 'k' }));
    webview.receive(request(3, 'state.get', { key: 'missing' }));
    webview.receive(request(4, 'state.keys'));
    webview.receive(request(5, 'state.delete', { key: 'k' }));
    await webview.settle();
    const byId = new Map(webview.sent.map((response) => [response.id, response]));
    assert.strictEqual(webview.sent.length, 5);
    assert.deepStrictEqual(byId.get(2)?.result, { found: true, value: { a: 1 } });
    assert.deepStrictEqual(byId.get(3)?.result, { found: false });
    assert.deepStrictEqual(byId.get(4)?.result, { keys: ['k'] });
    assert.deepStrictEqual(byId.get(5)?.result, { existed: true });
  });

  test('unknown method', async () => {
    bridge();
    webview.receive(request(1, 'nope'));
    webview.receive(request(2, 'toString'));
    await webview.settle();
    assert.deepStrictEqual(webview.sent.map((r) => r.error?.code), ['unknown-method', 'unknown-method']);
  });

  test('hostile params are rejected host-side', async () => {
    bridge();
    const hostile: unknown[] = [null, 5, 'x', [], { key: 5 }, { key: '' }, { key: 'a'.repeat(300) }, { key: 'k' }];
    hostile.forEach((params, i) => webview.receive(request(i + 1, 'state.set', params)));
    webview.receive(request(100, 'hello', { clientVersion: 5 }));
    await webview.settle();
    assert.strictEqual(webview.sent.length, hostile.length + 1);
    assert.ok(webview.sent.every((r) => r.error && ['invalid-params', 'limit-exceeded'].includes(r.error.code)));
  });

  test('permission-denied unless the manifest flag is truthy', async () => {
    const guarded: BridgeMethod = { name: 'secret', permission: 'execute', handler: () => 'ok' };
    bridge([guarded], makeEntry('denied', {}));
    webview.receive(request(1, 'secret'));
    await webview.settle();
    assert.strictEqual(webview.sent[0].error?.code, 'permission-denied');

    const granted = new FakeWebview();
    new BoardBridge(granted, makeEntry('granted', { execute: true }), [guarded], services, log);
    granted.receive(request(1, 'secret'));
    await granted.settle();
    assert.strictEqual(granted.sent[0].result, 'ok');

    const noManifest = new FakeWebview();
    new BoardBridge(noManifest, { ...makeEntry('none'), manifest: undefined }, [guarded], services, log);
    noManifest.receive(request(1, 'secret'));
    await noManifest.settle();
    assert.strictEqual(noManifest.sent[0].error?.code, 'permission-denied');
  });

  test('thrown errors map to internal with a sanitised message', async () => {
    bridge([{ name: 'boom', handler: () => { throw new Error('secret path C:\\x'); } }]);
    webview.receive(request(1, 'boom'));
    await webview.settle();
    assert.deepStrictEqual(webview.sent[0].error, { code: 'internal', message: 'internal error' });
    assert.ok(warnings.some((w) => w.includes('secret path')));
  });

  test('malformed messages are ignored without a response', async () => {
    bridge();
    for (const message of [null, undefined, 'x', 5, {}, { channel: 'board' }, { channel: 'board', v: 1, id: 'a', method: 'hello' }, { channel: 'x', v: 1, id: 1, method: 'hello' }, { channel: 'board', v: 1, id: 1, result: {} }]) {
      webview.receive(message);
    }
    await webview.settle();
    assert.strictEqual(webview.sent.length, 0);
  });

  test('dispose unsubscribes and stops responses', async () => {
    const instance = bridge();
    assert.strictEqual(webview.listeners, 1);
    instance.dispose();
    assert.strictEqual(webview.listeners, 0);
    instance.post('x');
    await webview.settle();
    assert.strictEqual(webview.sent.length, 0);
  });

  test('post sends an event envelope', async () => {
    const instance = bridge();
    instance.post('ping', { a: 1 });
    await webview.settle();
    assert.deepStrictEqual(webview.sent[0], { channel: 'board', v: 1, event: 'ping', data: { a: 1 } } as unknown as BridgeResponse);
  });
});
