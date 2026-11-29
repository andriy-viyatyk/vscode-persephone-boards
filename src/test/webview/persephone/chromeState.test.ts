import * as assert from 'assert';
import { ChromeState } from '../../../webview/persephone/chrome/chromeState';
import type { BoardStatusBarItem, BoardToolbarControlDescriptor } from '../../../webview/persephone/chrome/uiCatalog';

const button: BoardToolbarControlDescriptor = { id: 'go', type: 'button' };
const boardMenu = (items: { id: string; label: string }[]): BoardToolbarControlDescriptor => ({ id: 'more', type: 'menu', items, placement: 'board-menu' });
const text = (id: string, hidden?: boolean): BoardStatusBarItem => ({ id, type: 'text', text: id, ...(hidden === undefined ? {} : { hidden }) });

suite('chrome state (lazy visibility)', () => {
  test('a fresh state needs no bar', () => {
    const snapshot = new ChromeState(() => undefined).snapshot();
    assert.strictEqual(snapshot.toolbarVisible, false);
    assert.strictEqual(snapshot.footerVisible, false);
  });

  test('the toolbar shows for a control or non-empty text, and hides again', () => {
    const state = new ChromeState(() => undefined);
    state.setToolbar([button]);
    assert.strictEqual(state.snapshot().toolbarVisible, true);
    state.setToolbar([]);
    assert.strictEqual(state.snapshot().toolbarVisible, false);
    state.setToolbarText('12 items');
    assert.strictEqual(state.snapshot().toolbarVisible, true);
    state.setToolbarText('');
    assert.strictEqual(state.snapshot().toolbarVisible, false);
    state.setToolbar([button]);
    assert.strictEqual(state.snapshot().toolbarVisible, true, 'show, hide, show');
  });

  test('a board-menu-only toolbar shows only while the menu has items (they produce the "..." button)', () => {
    const state = new ChromeState(() => undefined);
    state.setToolbar([boardMenu([])]);
    assert.strictEqual(state.snapshot().toolbarVisible, false);
    state.setToolbar([boardMenu([{ id: 'a', label: 'A' }])]);
    assert.strictEqual(state.snapshot().toolbarVisible, true);
    state.setToolbar([boardMenu([]), button]);
    assert.strictEqual(state.snapshot().toolbarVisible, true);
  });

  test('the footer ignores hidden items; a non-empty status text shows it', () => {
    const state = new ChromeState(() => undefined);
    state.setStatusBar([text('a', true), text('b', true)]);
    assert.strictEqual(state.snapshot().footerVisible, false);
    state.updateStatusBar([{ id: 'b', hidden: false }]);
    assert.strictEqual(state.snapshot().footerVisible, true);
    state.setStatusBar([]);
    assert.strictEqual(state.snapshot().footerVisible, false);
    state.setStatusText('ready');
    assert.strictEqual(state.snapshot().footerVisible, true);
    state.setStatusText('');
    assert.strictEqual(state.snapshot().footerVisible, false);
  });

  test('the two bars are independent', () => {
    const state = new ChromeState(() => undefined);
    state.setToolbar([button]);
    const snapshot = state.snapshot();
    assert.deepStrictEqual([snapshot.toolbarVisible, snapshot.footerVisible], [true, false]);
  });

  test('subscribers hear every change in order and can unsubscribe', () => {
    const state = new ChromeState(() => undefined);
    const seen: string[] = [];
    const off = state.subscribe((snapshot) => void seen.push(snapshot.toolbarText));
    state.setToolbarText('a');
    state.setToolbarText('b');
    off();
    state.setToolbarText('c');
    assert.deepStrictEqual(seen, ['a', 'b']);
  });

  test('toolbar update warns for an unknown id and merges a known one', () => {
    const warnings: string[] = [];
    const state = new ChromeState((message) => void warnings.push(message));
    state.setToolbar([{ id: 't', type: 'toggle', value: false }]);
    state.updateToolbar([{ id: 'nope', label: 'x' }, { id: 't', value: true }]);
    assert.deepStrictEqual(warnings, ['Ignored board toolbar update for unknown control "nope".']);
    assert.strictEqual((state.snapshot().toolbar[0] as { value: boolean }).value, true);
  });
});

suite('chrome state (host-owned values)', () => {
  test('a user value is kept in the catalog without publishing and without changing identity', () => {
    const state = new ChromeState(() => undefined);
    state.setToolbar([{ id: 'live', type: 'toggle', value: false }, { id: 'q', type: 'input', value: '' }]);
    let published = 0;
    state.subscribe(() => { published += 1; });
    const before = state.snapshot().toolbar;
    state.recordUserValue('live', 'toggle', true);
    state.recordUserValue('q', 'input', 'abc');
    state.recordUserValue('q', 'toggle', true);
    state.recordUserValue('live', 'toggle', 'yes');
    const after = state.snapshot().toolbar;
    assert.strictEqual(published, 0);
    assert.strictEqual(after[0], before[0]);
    assert.deepStrictEqual(after.map((control) => 'value' in control ? control.value : undefined), [true, 'abc']);
    state.setStatusText('ready');
    assert.deepStrictEqual(state.snapshot().toolbar.map((control) => 'value' in control ? control.value : undefined), [true, 'abc'],
      'an unrelated render keeps the user values');
  });

  test('a later board update merges over the user value', () => {
    const state = new ChromeState(() => undefined);
    state.setToolbar([{ id: 'live', type: 'toggle', value: false, label: 'Live' }]);
    state.recordUserValue('live', 'toggle', true);
    state.updateToolbar([{ id: 'live', label: 'Live mode' }]);
    const control = state.snapshot().toolbar[0];
    assert.strictEqual(control.type === 'toggle' && control.value, true);
  });
});
