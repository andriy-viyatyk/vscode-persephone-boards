// Change delivery of the `settings` feature through the real `attachBoardBridge`: two panels of one board.
import * as assert from 'assert';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { SETTINGS_CHANGE_EVENT } from '../../bridge/protocol';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { stubPermissions } from '../helpers/fakeGrant';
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
    permissions: stubPermissions(),
  };
  const attach = (target = entry) => {
    const webview = new FakeBridgeWebview();
    const disposable = attachBoardBridge({ webview } as never, target, { kind: 'tab' }, services, log);
    return { webview, disposable };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  test('hello is the page-start signal and answers an empty object', async () => {
    const panel = attach(plain);
    assert.deepStrictEqual((await panel.webview.call('hello', {})).result, {});
    panel.disposable.dispose();
  });

  test('a change on the settings page reaches every panel of the board; other boards hear nothing', async () => {
    const a = attach();
    const b = attach();
    const unrelated = attach(other);
    const nothing = attach(plain);
    await settings.set(entry, 'n', 6);
    await settle();
    assert.deepStrictEqual(a.webview.eventsNamed(SETTINGS_CHANGE_EVENT).map((event) => event.data), [{ changes: [{ id: 'n', value: 6 }] }]);
    assert.strictEqual(b.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 1);
    assert.strictEqual(unrelated.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 0);
    assert.strictEqual(nothing.webview.events.length, 0);

    b.disposable.dispose();
    await settings.set(entry, 'n', 7);
    await settle();
    assert.strictEqual(b.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 1);
    assert.strictEqual(a.webview.eventsNamed(SETTINGS_CHANGE_EVENT).length, 2);
    for (const panel of [a, unrelated, nothing]) {
      panel.disposable.dispose();
    }
  });
});
