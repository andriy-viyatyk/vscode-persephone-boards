import * as assert from 'assert';
import { fromPanel, fromView } from '../../host/pageVisibilitySource';

class FakeEvent {
  readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  };
  fire(): void {
    [...this.listeners].forEach((listener) => listener());
  }
}

suite('pageVisibilitySource', () => {
  test('a panel notifies once per change of visible and ignores active-only changes', () => {
    const event = new FakeEvent();
    const state = { visible: true };
    const fake = { get visible() { return state.visible; }, onDidChangeViewState: event.subscribe };
    const source = fromPanel(fake);
    const seen: boolean[] = [];
    source.onDidChange((visible) => void seen.push(visible));
    event.fire();
    assert.deepStrictEqual(seen, []);
    state.visible = false;
    event.fire();
    event.fire();
    state.visible = true;
    event.fire();
    assert.deepStrictEqual(seen, [false, true]);
  });

  test('a view follows onDidChangeVisibility', () => {
    const event = new FakeEvent();
    const state = { visible: false };
    const source = fromView({ get visible() { return state.visible; }, onDidChangeVisibility: event.subscribe });
    assert.strictEqual(source.visible, false);
    const seen: boolean[] = [];
    source.onDidChange((visible) => void seen.push(visible));
    state.visible = true;
    event.fire();
    assert.deepStrictEqual(seen, [true]);
    assert.strictEqual(source.visible, true);
  });

  test('reading after dispose is false; dispose unsubscribes', () => {
    const event = new FakeEvent();
    let disposed = false;
    const fake = {
      get visible(): boolean {
        if (disposed) {
          throw new Error('Webview is disposed');
        }
        return true;
      },
      onDidChangeViewState: event.subscribe,
    };
    const source = fromPanel(fake);
    const seen: boolean[] = [];
    const subscription = source.onDidChange((visible) => void seen.push(visible));
    disposed = true;
    assert.strictEqual(source.visible, false);
    event.fire();
    assert.deepStrictEqual(seen, [false]);
    subscription.dispose();
    assert.strictEqual(event.listeners.size, 0);
  });
});
