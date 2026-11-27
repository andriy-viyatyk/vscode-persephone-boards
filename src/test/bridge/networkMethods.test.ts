import * as assert from 'assert';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { createNetworkMethods, type BoardNetworkPort } from '../../bridge/networkMethods';
import type { FetchRequest } from '../../network/fetchRequest';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeBridgeWebview } from '../helpers/fakeBridgeWebview';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { makeBoardEntry } from '../helpers/testPermissions';

suite('network bridge methods', () => {
  let webview: FakeBridgeWebview;
  let grants: MutableGrant;
  let fetched: { request: FetchRequest; mode: string }[];
  let cancelled: string[];
  const log = { info: () => undefined, warn: () => undefined };
  const port: BoardNetworkPort = {
    info: (mode) => ({ mode, defaultTimeoutMs: 1, maxTimeoutMs: 2, maxResponseBytes: 3, maxRequestBodyBytes: 4, maxRedirects: 5, maxConcurrent: 6 }),
    fetch: async (request, mode) => {
      fetched.push({ request, mode });
      return { status: 200, statusText: 'OK', headers: {}, url: request.url.href, redirected: false, body: 'b' };
    },
    cancel: (id) => {
      cancelled.push(id);
      return id === 'known';
    },
  };

  setup(() => {
    webview = new FakeBridgeWebview();
    grants = new MutableGrant(false, false, false, 'internet');
    fetched = [];
    cancelled = [];
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    new BoardBridge(webview, makeBoardEntry('b'), [...BRIDGE_METHODS, ...createNetworkMethods(port)], services, log);
  });

  test('info reports the granted mode; fetch parses params in that mode and reaches the port', async () => {
    assert.strictEqual(((await webview.call('network.info')).result as { mode: string }).mode, 'internet');
    const response = await webview.call('network.fetch', { id: 'n1', url: 'https://e.test/x', method: 'post', body: 'b' });
    assert.strictEqual((response.result as { status: number }).status, 200);
    assert.strictEqual(fetched[0].mode, 'internet');
    assert.strictEqual(fetched[0].request.method, 'POST');
    grants.set(false, false, false, 'full');
    assert.strictEqual(((await webview.call('network.info')).result as { mode: string }).mode, 'full');
  });

  test('info and fetch need the network grant; cancel works after a revoke', async () => {
    grants.set(false);
    for (const [method, params] of [
      ['network.info', {}],
      ['network.fetch', { id: 'n1', url: 'https://e.test/' }],
    ] as const) {
      const response = await webview.call(method, params);
      assert.strictEqual(response.error?.code, 'permission-denied', method);
      assert.match(response.error?.message ?? '', /network/);
    }
    assert.strictEqual(fetched.length, 0);
    assert.deepStrictEqual((await webview.call('network.cancel', { id: 'known' })).result, { cancelled: true });
    assert.deepStrictEqual(cancelled, ['known']);
  });

  test('param validation errors are invalid-params and never reach the port', async () => {
    for (const params of [undefined, [], { id: 'n1' }, { id: 'n1', url: 'ftp://e.test/' }, { id: 'n1', url: 'https://u:p@e.test/' }, { id: 'n1', url: 'https://e.test/', headers: { host: 'x' } }]) {
      assert.strictEqual((await webview.call('network.fetch', params)).error?.code, 'invalid-params', JSON.stringify(params));
    }
    assert.strictEqual((await webview.call('network.cancel', {})).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('network.cancel', { id: 5 })).error?.code, 'invalid-params');
    assert.strictEqual(fetched.length, 0);
  });
});
