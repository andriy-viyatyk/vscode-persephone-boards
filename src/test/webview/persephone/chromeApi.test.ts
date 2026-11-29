import * as assert from 'assert';
import { createChromeApi } from '../../../webview/persephone/chrome-api';
import { makeDeps } from './helpers';

interface ToolbarApi {
  set(controls: unknown): void;
  update(partial: unknown): void;
  setText(text: unknown): void;
  onAction(callback: (event: unknown) => void): () => void;
}
interface StatusBarApi {
  set(items: unknown): void;
  update(id: string, patch: unknown): void;
  onAction(callback: (event: unknown) => void): () => void;
}
interface ChromeApi {
  toolbar: ToolbarApi;
  statusBar: StatusBarApi;
  setStatusText(text: unknown): void;
}

function setup() {
  const warnings: string[] = [];
  const errors: unknown[][] = [];
  const { deps, chrome } = makeDeps({ log: { warn: (message: string) => void warnings.push(message), error: (...args: unknown[]) => void errors.push(args) } });
  const api = createChromeApi(deps).api as ChromeApi;
  return { api, chrome, warnings, errors };
}

suite('persephone.toolbar / statusBar / setStatusText', () => {
  test('exactly Persephone members', () => {
    const { api } = setup();
    assert.deepStrictEqual(Object.keys(api).sort(), ['setStatusText', 'statusBar', 'toolbar']);
    assert.deepStrictEqual(Object.keys(api.toolbar).sort(), ['onAction', 'set', 'setText', 'update']);
    assert.deepStrictEqual(Object.keys(api.statusBar).sort(), ['onAction', 'set', 'update']);
  });

  test('nothing is rendered before the first call', () => {
    assert.strictEqual(setup().chrome.snapshots.length, 0);
  });

  test('set validates, stores and renders the toolbar', () => {
    const { api, chrome, warnings } = setup();
    api.toolbar.set([{ id: 'go', type: 'button', label: 'Go' }, { id: '!', type: 'button' }]);
    assert.strictEqual(chrome.last?.toolbar.length, 1);
    assert.strictEqual(chrome.last?.toolbarVisible, true);
    assert.deepStrictEqual(warnings, ['Ignored an invalid board toolbar control descriptor.']);
  });

  test('a non-array is coerced to [] silently', () => {
    const { api, chrome, warnings } = setup();
    api.toolbar.set('nope');
    api.toolbar.update(7);
    api.statusBar.set(null);
    assert.deepStrictEqual(warnings, []);
    assert.strictEqual(chrome.last?.toolbarVisible, false);
    assert.strictEqual(chrome.last?.footerVisible, false);
  });

  test('update before set warns per patch for unknown controls', () => {
    const { api, warnings } = setup();
    api.toolbar.update([{ id: 'a', label: 'x' }, { id: 'b', label: 'y' }]);
    assert.deepStrictEqual(warnings, ['Ignored board toolbar update for unknown control "a".', 'Ignored board toolbar update for unknown control "b".']);
  });

  test('statusBar.update before a set is silent; an unknown id after a set warns', () => {
    const { api, warnings } = setup();
    api.statusBar.update('a', { text: 'x' });
    assert.deepStrictEqual(warnings, []);
    api.statusBar.set([{ id: 'a', type: 'text', text: 'one' }]);
    api.statusBar.update('zzz', { text: 'x' });
    assert.deepStrictEqual(warnings, ['Ignored board status-bar update for unknown item "zzz".']);
    api.statusBar.update('a', { text: 'two' });
    assert.strictEqual(warnings.length, 1, 'a known id does not warn');
  });

  test('statusBar.update merges over the item', () => {
    const { api, chrome } = setup();
    api.statusBar.set([{ id: 'a', type: 'text', text: 'one' }]);
    api.statusBar.update('a', { text: 'two', tone: 'error' });
    assert.deepStrictEqual(chrome.last?.statusItems, [{ id: 'a', text: 'two', tone: 'error', type: 'text' }]);
  });

  test('setText and setStatusText coerce non-strings like Persephone', () => {
    const { api, chrome } = setup();
    api.toolbar.setText(12);
    assert.strictEqual(chrome.last?.toolbarText, '12');
    api.toolbar.setText(undefined);
    assert.strictEqual(chrome.last?.toolbarText, '');
    api.setStatusText(null);
    assert.strictEqual(chrome.last?.statusText, '');
    api.setStatusText(false);
    assert.strictEqual(chrome.last?.statusText, 'false');
    assert.strictEqual(chrome.last?.footerVisible, true);
  });

  test('setStatusText never throws', () => {
    const { api } = setup();
    assert.doesNotThrow(() => api.setStatusText({ toString: () => { throw new Error('boom'); } }));
  });

  test('toolbar.onAction: filtered like Persephone; a button carries no value; unsubscribe works', () => {
    const { api, chrome } = setup();
    const seen: unknown[] = [];
    const off = api.toolbar.onAction((event) => void seen.push(event));
    const sink = chrome.sinks!.toolbar;
    sink({ id: 'go', type: 'button', value: 'ignored' });
    sink({ id: 't', type: 'toggle', value: true });
    sink({ id: 'i', type: 'input', value: 'text' });
    sink({ id: 'm', type: 'menu' });
    sink({ id: '', type: 'button' });
    sink({ id: 'x', type: 'slider' });
    sink({ id: 'x', type: 'input', value: 3 });
    sink({ id: 7, type: 'button' });
    assert.deepStrictEqual(seen, [
      { id: 'go', type: 'button' },
      { id: 't', type: 'toggle', value: true },
      { id: 'i', type: 'input', value: 'text' },
      { id: 'm', type: 'menu' },
    ]);
    off();
    sink({ id: 'go', type: 'button' });
    assert.strictEqual(seen.length, 4);
  });

  test('statusBar.onAction: the id must be a safe id', () => {
    const { api, chrome } = setup();
    const seen: unknown[] = [];
    api.statusBar.onAction((event) => void seen.push(event));
    chrome.sinks!.statusBar({ id: 'a-1' });
    chrome.sinks!.statusBar({ id: '-bad' });
    chrome.sinks!.statusBar({ id: 4 });
    assert.deepStrictEqual(seen, [{ id: 'a-1' }]);
  });

  test('a throwing listener is reported with Persephone\'s label and does not stop the others', () => {
    const { api, chrome, errors } = setup();
    const seen: unknown[] = [];
    api.toolbar.onAction(() => { throw new Error('bad'); });
    api.toolbar.onAction((event) => void seen.push(event));
    chrome.sinks!.toolbar({ id: 'go', type: 'button' });
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(errors[0][0], 'persephone.toolbar.onAction callback error:');
    api.statusBar.onAction(() => { throw new Error('bad'); });
    chrome.sinks!.statusBar({ id: 'a' });
    assert.strictEqual(errors[1][0], 'persephone.statusBar.onAction callback error:');
  });

  test('there is no replay for a late listener', () => {
    const { api, chrome } = setup();
    chrome.sinks!.toolbar({ id: 'go', type: 'button' });
    const seen: unknown[] = [];
    api.toolbar.onAction((event) => void seen.push(event));
    assert.deepStrictEqual(seen, []);
  });
});
