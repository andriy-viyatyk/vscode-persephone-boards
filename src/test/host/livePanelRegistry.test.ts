import * as assert from 'assert';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import { makeBoardEntry } from '../helpers/testPermissions';

suite('LivePanelRegistry', () => {
  test('reloads only matching panels, with the given mode', async () => {
    const registry = new LivePanelRegistry();
    const calls: string[] = [];
    const a = makeBoardEntry('a');
    const b = makeBoardEntry('b');
    registry.register(a, async (mode) => void calls.push(`a:${mode}`));
    registry.register(a, async (mode) => void calls.push(`a2:${mode}`));
    registry.register(b, async (mode) => void calls.push(`b:${mode}`));
    await registry.reloadWhere((entry) => entry.id === 'a', 'silent');
    assert.deepStrictEqual(calls.sort(), ['a2:silent', 'a:silent']);
  });

  test('dispose unregisters; a failing reload does not reject', async () => {
    const registry = new LivePanelRegistry();
    const calls: string[] = [];
    const entry = makeBoardEntry('a');
    const first = registry.register(entry, async () => void calls.push('first'));
    registry.register(entry, async () => {
      throw new Error('boom');
    });
    assert.strictEqual(registry.size, 2);
    first.dispose();
    assert.strictEqual(registry.size, 1);
    await registry.reloadWhere(() => true, 'toast');
    assert.deepStrictEqual(calls, []);
  });
});
