import * as assert from 'assert';
import { createPageApi } from '../../../webview/persephone/page-api';
import type { HandshakeInfo } from '../../../webview/persephone/types';
import { makeDeps } from './helpers';

type Page = { readonly visible: boolean; onVisibilityChange(cb: unknown): () => void };

function build(info: HandshakeInfo | Error = { contentHost: false, visible: true, busy: false }) {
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
    const { page, transport } = build({ contentHost: false, visible: true, busy: false });
    assert.strictEqual(page.visible, false);
    await flush();
    assert.strictEqual(page.visible, true);
    transport.event('persephone.page.visibility', { visible: false });
    assert.strictEqual(page.visible, false);
    transport.event('persephone.page.visibility', { visible: 'x' });
    assert.strictEqual(page.visible, false);
  });

  test('replays inside add, fires on change only, unsubscribe works', async () => {
    const { page, transport } = build({ contentHost: false, visible: true, busy: false });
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

type BusyApi = { setBoardBusy(busy: unknown): void; getBoardBusy(): Promise<boolean> };

function buildBusy(info: HandshakeInfo | Error = { contentHost: false, visible: true, busy: false }) {
  const env = makeDeps({ whenHandshake: () => (info instanceof Error ? Promise.reject(info) : Promise.resolve(info)) });
  const api = createPageApi(env.deps).api as BusyApi;
  return { ...env, api };
}

suite('persephone setBoardBusy / getBoardBusy', () => {
  test('getBoardBusy is false on a fresh page, then the host value from the handshake', async () => {
    assert.strictEqual(await buildBusy().api.getBoardBusy(), false);
    assert.strictEqual(await buildBusy({ contentHost: false, visible: true, busy: true }).api.getBoardBusy(), true);
  });

  test('setBoardBusy stores a coerced boolean and tells the host', async () => {
    const { api, transport } = buildBusy({ contentHost: false, visible: true, busy: true });
    api.setBoardBusy(0);
    assert.strictEqual(await api.getBoardBusy(), false, 'the local value wins over the handshake');
    api.setBoardBusy('yes');
    assert.strictEqual(await api.getBoardBusy(), true);
    const fired = transport.posted.filter((message) => (message as { method?: string }).method === 'persephone.busy').map((message) => (message as { params?: unknown }).params);
    assert.deepStrictEqual(fired, [{ busy: false }, { busy: true }]);
    await flush();
  });

  test('a set before the handshake settles the latch: the handshake value no longer overrides it', async () => {
    const { api } = buildBusy({ contentHost: false, visible: true, busy: true });
    api.setBoardBusy(false);
    await flush();
    assert.strictEqual(await api.getBoardBusy(), false);
  });

  test('a failed handshake rejects getBoardBusy with the plain host-unavailable error, setBoardBusy still works', async () => {
    const { api } = buildBusy(new Error('x'));
    await assert.rejects(api.getBoardBusy(), (error: Error & { code?: string }) => {
      assert.strictEqual(error.message, 'Persephone host is unavailable.');
      assert.strictEqual(error.code, undefined);
      return true;
    });
    api.setBoardBusy(true);
    assert.strictEqual(await api.getBoardBusy(), true);
  });
});
