import * as assert from 'assert';
import { BoardBusyState } from '../../host/boardBusyState';

suite('BoardBusyState', () => {
  test('a board is busy while any of its pages is; events only on a real change of the board', () => {
    const state = new BoardBusyState();
    const events: string[][] = [];
    state.onDidChange((keys) => events.push(keys));
    const first = state.panel('a');
    const second = state.panel('a');
    assert.strictEqual(state.isBusy('a'), false);
    first.set(true);
    first.set(true);
    assert.deepStrictEqual(events, [['a']]);
    second.set(true);
    assert.deepStrictEqual(events, [['a']], 'a second busy page changes nothing');
    first.set(false);
    assert.strictEqual(state.isBusy('a'), true);
    assert.strictEqual(events.length, 1);
    second.set(false);
    assert.strictEqual(state.isBusy('a'), false);
    assert.deepStrictEqual(events, [['a'], ['a']]);
  });

  test('busyKeys lists distinct boards; get() reports the page flag', () => {
    const state = new BoardBusyState();
    const a1 = state.panel('a');
    const a2 = state.panel('a');
    const b = state.panel('b');
    a1.set(true);
    a2.set(true);
    b.set(true);
    assert.deepStrictEqual(state.busyKeys().sort(), ['a', 'b']);
    assert.strictEqual(a1.get(), true);
    assert.strictEqual(state.panel('c').get(), false);
  });

  test('dispose clears the page flag (once) and reports the change', () => {
    const state = new BoardBusyState();
    const events: string[][] = [];
    const page = state.panel('a');
    page.set(true);
    state.onDidChange((keys) => events.push(keys));
    page.dispose();
    page.dispose();
    assert.strictEqual(page.get(), false);
    assert.strictEqual(state.isBusy('a'), false);
    assert.deepStrictEqual(events, [['a']]);
  });

  test('a disposed listener is not called', () => {
    const state = new BoardBusyState();
    const events: string[][] = [];
    const subscription = state.onDidChange((keys) => events.push(keys));
    subscription.dispose();
    state.panel('a').set(true);
    assert.deepStrictEqual(events, []);
  });
});
