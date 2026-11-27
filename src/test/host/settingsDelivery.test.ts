// Change delivery of the `settings` feature through the real `attachBoardBridge`: two panels of one board.
import * as assert from 'assert';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { SETTINGS_CHANGE_EVENT } from '../../bridge/protocol';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { fakeGrant } from '../helpers/fakeGrant';
import { FakeBridgeWebview } from '../helpers/fakeBridgeWebview';
import { createFakeSettings } from '../helpers/fakeSettings';
import { FakeMemento } from '../helpers/fakeMemento';
import { makeBoardEntry } from '../helpers/testPermissions';

const log = { info: () => undefined, warn: () => undefined };
const declarations = [{ id: 'n', type: 'number', default: 1 }];

suite('settings change delivery between panels', () => {
  const entry = makeBoardEntry('b', {}, { settings: declarations });
  const other = makeBoardEntry('other', {}, { settings: declarations });
  const plain = makeBoardEntry('plain');
  const settings = createFakeSettings();
  const services: BridgeServices = {
    state: new BoardStateStore(new FakeMemento()),
    settings,
    themeKind: () => 'dark',
    permissions: { effective: () => fakeGrant(false) },
  };
  const attach = (target = entry) => {
    const webview = new FakeBridgeWebview();
    const disposable = attachBoardBridge({ webview } as never, target, { kind: 'tab' }, services, log);
    return { webview, disposable };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  test('hello reports settings only for a board with declarations', async () => {
    const withSettings = attach();
    const without = attach(plain);
    assert.deepStrictEqual((await withSettings.webview.call('hello', {})).result, {
      version: '0.4.0',
      features: ['state', 'theme', 'settings'],
      themeKind: 'dark',
    });
    assert.deepStrictEqual(((await without.webview.call('hello', {})).result as { features: string[] }).features, ['state', 'theme']);
    withSettings.disposable.dispose();
    without.disposable.dispose();
  });

  test('a set in panel A reaches panel B but not A; the page (no origin) reaches both; other boards hear nothing', async () => {
    const a = attach();
    const b = attach();
    const unrelated = attach(other);
    const nothing = attach(plain);
    assert.strictEqual((await a.webview.call('settings.set', { id: 'n', value: 5 })).error, undefined);
    await settle();
    assert.deepStrictEqual(b.webview.eventsNamed(SETTINGS_CHANGE_EVENT).map((event) => event.data), [{ changes: [{ id: 'n', value: 5 }] }]);
    assert.strictEqual(a.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 0);

    await settings.set(entry, 'n', 6); // the settings page: no origin
    await settle();
    assert.strictEqual(a.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 1);
    assert.strictEqual(b.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 2);
    assert.strictEqual(unrelated.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 0);
    assert.strictEqual(nothing.webview.events.length, 0);

    b.disposable.dispose();
    await settings.set(entry, 'n', 7);
    await settle();
    assert.strictEqual(b.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 2);
    assert.strictEqual(a.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 2);
    for (const panel of [a, unrelated, nothing]) {
      panel.disposable.dispose();
    }
  });

  test('openPage rejects until a settings page hook is present', async () => {
    const panel = attach();
    assert.strictEqual((await panel.webview.call('settings.openPage')).error?.code, 'not-found');
    const opened: string[] = [];
    const withPage = new FakeBridgeWebview();
    const disposable = attachBoardBridge({ webview: withPage } as never, entry, { kind: 'tab' }, { ...services, settingsPage: { open: (e) => void opened.push(e.id) } }, log);
    assert.deepStrictEqual((await withPage.call('settings.openPage')).result, {});
    assert.deepStrictEqual(opened, ['b']);
    disposable.dispose();
    panel.disposable.dispose();
  });
});
