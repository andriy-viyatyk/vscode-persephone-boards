import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { parseBoardManifest } from '../../board/boardManifest';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { createDocumentMethods, type BoardDocumentPort } from '../../bridge/documentMethods';
import { MAX_DOCUMENT_CHARS } from '../../bridge/documentText';
import type { BridgeResponse } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';
import { createTestPermissions } from '../helpers/testPermissions';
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
  receive(message: unknown): void {
    this.handler?.(message);
  }
  async settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const entry: BoardEntry = {
  key: '/boards/b',
  id: 'b',
  folder: { fsPath: '/boards/b' } as vscode.Uri,
  source: 'folders',
  status: 'ok',
  name: 'b',
  manifest: parseBoardManifest({ schemaVersion: 1, name: 'b' }),
  issues: [],
  hasEntryHtml: true,
};

const request = (id: number, method: string, params?: unknown) => ({ channel: 'board', v: 1, id, method, params });

suite('document methods', () => {
  const log = { info: () => undefined, warn: () => undefined };
  const services: BridgeServices = {
    state: new BoardStateStore(new FakeMemento()),
    settings: createFakeSettings(), themeKind: () => 'dark',
    permissions: createTestPermissions().service,
  };
  const calls: string[] = [];
  let fail = false;
  const info = { fileName: 'a.txt', languageId: 'plaintext', isUntitled: false, isDirty: false, version: 1, eol: 'lf' as const };
  const port: BoardDocumentPort = {
    info: async () => info,
    getText: async () => {
      if (fail) {
        throw new Error('boom');
      }
      return 'text';
    },
    setText: async (text) => {
      calls.push(text);
      return { changed: true, version: 2 };
    },
    save: async () => true,
  };
  let webview: FakeWebview;

  setup(() => {
    calls.length = 0;
    fail = false;
    webview = new FakeWebview();
  });

  const bridge = (withDocument = true) =>
    new BoardBridge(webview, entry, withDocument ? [...BRIDGE_METHODS, ...createDocumentMethods(port)] : BRIDGE_METHODS, services, log);

  test('result shapes', async () => {
    bridge();
    webview.receive(request(1, 'document.info'));
    webview.receive(request(2, 'document.getText'));
    webview.receive(request(3, 'document.setText', { text: 'x' }));
    webview.receive(request(4, 'document.save'));
    await webview.settle();
    const byId = new Map(webview.sent.map((r) => [r.id, r]));
    assert.deepStrictEqual(byId.get(1)?.result, info);
    assert.deepStrictEqual(byId.get(2)?.result, { text: 'text' });
    assert.deepStrictEqual(byId.get(3)?.result, { changed: true, version: 2 });
    assert.deepStrictEqual(byId.get(4)?.result, { saved: true });
    assert.deepStrictEqual(calls, ['x']);
  });

  test('setText validates params', async () => {
    bridge();
    [undefined, null, 5, [], { text: 5 }, {}].forEach((params, index) => webview.receive(request(index + 1, 'document.setText', params)));
    webview.receive(request(10, 'document.setText', { text: 'x'.repeat(MAX_DOCUMENT_CHARS + 1) }));
    await webview.settle();
    for (const response of webview.sent) {
      assert.strictEqual(response.error?.code, response.id === 10 ? 'limit-exceeded' : 'invalid-params', `id ${response.id}`);
    }
    assert.strictEqual(webview.sent.length, 7);
    assert.deepStrictEqual(calls, []);
  });

  test('port failure maps to internal', async () => {
    bridge();
    fail = true;
    webview.receive(request(1, 'document.getText'));
    await webview.settle();
    assert.strictEqual(webview.sent[0].error?.code, 'internal');
  });

  test('a bridge without document methods answers unknown-method', async () => {
    bridge(false);
    webview.receive(request(1, 'document.getText'));
    await webview.settle();
    assert.strictEqual(webview.sent[0].error?.code, 'unknown-method');
  });
});
