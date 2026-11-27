import * as assert from 'assert';
import { BoardBridge } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeServices } from '../../bridge/bridgeMethods';
import { BridgeFailure } from '../../bridge/protocol';
import { createSettingsMethods, type BoardSettingsPort } from '../../bridge/settingsMethods';
import { fakeGrant } from '../helpers/fakeGrant';
import { FakeBridgeWebview } from '../helpers/fakeBridgeWebview';
import { createFakeSettings } from '../helpers/fakeSettings';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';
import { BoardSettingsService } from '../../settings/boardSettingsService';

suite('settings bridge methods', () => {
  const entry = makeBoardEntry('b', {}, { settings: [{ id: 'n', type: 'number', default: 1 }, { id: 'constructor', type: 'string', default: 'd' }] });
  let webview: FakeBridgeWebview;
  let service: BoardSettingsService;
  let opened: string[];
  let pageAvailable: boolean;

  setup(() => {
    webview = new FakeBridgeWebview();
    service = createFakeSettings();
    opened = [];
    pageAvailable = false;
    const port: BoardSettingsPort = {
      getAll: () => service.getAll(entry),
      get: (id) => service.get(entry, id),
      set: (id, value) => service.set(entry, id, value),
      openPage: async () => {
        if (!pageAvailable) {
          throw new BridgeFailure('not-found', 'the Board Settings page is not available yet');
        }
        opened.push(entry.id);
      },
    };
    // A none-grant: the methods have no `requires`.
    const services: BridgeServices = {
      state: new BoardStateStore(new FakeMemento()),
      settings: service,
      themeKind: () => 'dark',
      permissions: { effective: () => fakeGrant(false) },
    };
    new BoardBridge(webview, entry, [...BRIDGE_METHODS, ...createSettingsMethods(port)], services, { info: () => undefined, warn: () => undefined });
  });
  teardown(() => service.dispose());

  test('getAll / get / set results, no permission needed', async () => {
    const all = (await webview.call('settings.getAll')).result as { values: object };
    assert.deepStrictEqual({ ...all.values }, { n: 1, constructor: 'd' });
    assert.deepStrictEqual((await webview.call('settings.get', { id: 'n' })).result, { value: 1 });
    assert.deepStrictEqual((await webview.call('settings.set', { id: 'n', value: 5 })).result, {});
    assert.deepStrictEqual((await webview.call('settings.get', { id: 'n' })).result, { value: 5 });
    assert.deepStrictEqual((await webview.call('settings.get', { id: 'constructor' })).result, { value: 'd' });
  });

  test('invalid params and unknown ids', async () => {
    assert.strictEqual((await webview.call('settings.get', { id: 'zzz' })).error?.code, 'not-found');
    assert.strictEqual((await webview.call('settings.get', {})).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('settings.get', [])).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('settings.set', { id: 'n', value: 'x' })).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('settings.set', { id: 'n' })).error?.code, 'invalid-params');
    assert.strictEqual((await webview.call('settings.set', { id: 'n', value: Number.POSITIVE_INFINITY })).error?.code, 'invalid-params');
    assert.strictEqual((await service.get(entry, 'n')), 1);
  });

  test('openPage rejects with not-found until the page exists', async () => {
    const refused = await webview.call('settings.openPage');
    assert.strictEqual(refused.error?.code, 'not-found');
    assert.match(refused.error?.message ?? '', /not available/);
    pageAvailable = true;
    assert.deepStrictEqual((await webview.call('settings.openPage')).result, {});
    assert.deepStrictEqual(opened, ['b']);
  });
});
