import * as assert from 'assert';
import { createPageApi } from '../../../webview/persephone/page-api';
import type { HandshakeInfo } from '../../../webview/persephone/types';
import { makeDeps } from './helpers';

type Page = { readonly visible: boolean; onVisibilityChange(cb: unknown): () => void };

function build(info: HandshakeInfo | Error = { contentHost: false, visible: true }) {
  const env = makeDeps({
    whenHandshake: () => (info instanceof Error ? Promise.reject(info) : Promise.resolve(info)),
    log: { error: () => undefined, warn: () => undefined },
  });
  const page = (createPageApi(env.deps).api as { page: Page }).page;
  return { ...env, page };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

suite('persephone page', () => {
  test('own keys are exactly visible and onVisibilityChange; visible is a getter', () => {
    const { page } = build();
    assert.deepStrictEqual(Object.keys(page).sort(), ['onVisibilityChange', 'visible']);
    assert.ok(Object.getOwnPropertyDescriptor(page, 'visible')?.get);
    for (const absent of ['setModified', 'onSaveRequest', 'onDiscardRequest', 'setMuted', 'onMuteToggle']) {
      assert.strictEqual((page as unknown as Record<string, unknown>)[absent], undefined, absent);
    }
  });

  test('starts false, the handshake sets it, an event updates it', async () => {
    const { page, transport } = build({ contentHost: false, visible: true });
    assert.strictEqual(page.visible, false);
    await flush();
    assert.strictEqual(page.visible, true);
    transport.event('persephone.page.visibility', { visible: false });
    assert.strictEqual(page.visible, false);
    transport.event('persephone.page.visibility', { visible: 'x' });
    assert.strictEqual(page.visible, false);
  });

  test('replays inside add, fires on change only, unsubscribe works', async () => {
    const { page, transport } = build({ contentHost: false, visible: true });
    await flush();
    const seen: boolean[] = [];
    const off = page.onVisibilityChange((visible: boolean) => void seen.push(visible));
    assert.deepStrictEqual(seen, [true]);
    transport.event('persephone.page.visibility', { visible: true });
    assert.deepStrictEqual(seen, [true]);
    transport.event('persephone.page.visibility', { visible: false });
    transport.event('persephone.page.visibility', { visible: true });
    assert.deepStrictEqual(seen, [true, false, true]);
    off();
    transport.event('persephone.page.visibility', { visible: false });
    assert.deepStrictEqual(seen, [true, false, true]);
  });

  test('a non-function throws the exact TypeError', () => {
    const { page } = build();
    assert.throws(() => page.onVisibilityChange('nope'), (error: Error) => {
      assert.ok(error instanceof TypeError);
      assert.strictEqual(error.message, 'persephone.page.onVisibilityChange expects a function.');
      return true;
    });
  });

  test('a failed handshake leaves visible false', async () => {
    const { page } = build(new Error('x'));
    await flush();
    assert.strictEqual(page.visible, false);
  });
});
