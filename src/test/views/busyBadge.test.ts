import * as assert from 'assert';
import { BoardBusyState } from '../../host/boardBusyState';
import { BusyBadge } from '../../views/busyBadge';

suite('BusyBadge', () => {
  test('shows the number of busy boards with a singular and a plural tooltip, and hides at zero', () => {
    const state = new BoardBusyState();
    const view: { badge: { value: number; tooltip: string } | undefined } = { badge: { value: 9, tooltip: 'stale' } };
    const badge = new BusyBadge(view, state);
    assert.strictEqual(view.badge, undefined, 'cleared at construction');
    const a = state.panel('a');
    a.set(true);
    assert.deepStrictEqual(view.badge, { value: 1, tooltip: '1 busy board' });
    const a2 = state.panel('a');
    a2.set(true);
    assert.deepStrictEqual(view.badge, { value: 1, tooltip: '1 busy board' }, 'a board in two panels counts once');
    const b = state.panel('b');
    b.set(true);
    assert.deepStrictEqual(view.badge, { value: 2, tooltip: '2 busy boards' });
    a.set(false);
    a2.dispose();
    b.dispose();
    assert.strictEqual(view.badge, undefined);
    b.set(true);
    badge.dispose();
    assert.strictEqual(view.badge, undefined);
    b.set(false);
    b.set(true);
    assert.strictEqual(view.badge, undefined, 'a disposed badge no longer updates');
  });
});
