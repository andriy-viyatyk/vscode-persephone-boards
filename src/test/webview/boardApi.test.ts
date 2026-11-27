import * as assert from 'assert';
import type { ThemeKind } from '../../bridge/protocol';
import { createBoardApi, type ThemeSource } from '../../webview/boardApi';
import { BoardBridgeError, BridgeClient } from '../../webview/bridgeClient';
import { themeKindFromClasses } from '../../webview/themeKind';

class FakeTheme implements ThemeSource {
  kind: ThemeKind | undefined = 'dark';
  subscribers = 0;
  private callbacks = new Set<() => void>();
  current(): ThemeKind | undefined {
    return this.kind;
  }
  subscribe(callback: () => void): () => void {
    this.subscribers++;
    this.callbacks.add(callback);
    return () => {
      this.subscribers--;
      this.callbacks.delete(callback);
    };
  }
  change(kind: ThemeKind): void {
    this.kind = kind;
    this.callbacks.forEach((callback) => callback());
  }
}

function makeClient(timeoutMs = 50) {
  const posted: Record<string, unknown>[] = [];
  const client = new BridgeClient({ postMessage: (message) => posted.push(message as Record<string, unknown>) }, timeoutMs);
  return { client, posted };
}

const boot = { v: 1 as const, version: '0.2.0', features: ['state' as const, 'theme' as const], themeKind: 'dark' as const };

suite('webview bridge client and boardApi', () => {
  test('request resolves, rejects with BoardBridgeError, ignores foreign traffic', async () => {
    const { client, posted } = makeClient();
    const ok = client.request('a');
    const bad = client.request('b', { x: 1 });
    client.handleMessage({ foo: 'bar' });
    client.handleMessage('x');
    client.handleMessage({ channel: 'board', v: 1, id: 1, result: 42 });
    client.handleMessage({ channel: 'board', v: 1, id: 2, error: { code: 'invalid-params', message: 'nope' } });
    client.handleMessage({ channel: 'board', v: 1, id: 99, result: 1 });
    assert.strictEqual(await ok, 42);
    await assert.rejects(bad, (e: unknown) => e instanceof BoardBridgeError && e.name === 'BoardBridgeError' && e.code === 'invalid-params');
    assert.deepStrictEqual(posted.map((m) => m.id), [1, 2]);
    assert.strictEqual(posted[1].method, 'b');
  });

  test('request times out with code internal', async () => {
    const { client } = makeClient(10);
    await assert.rejects(client.request('slow'), (e: unknown) => e instanceof BoardBridgeError && e.code === 'internal' && /did not answer/.test(e.message));
  });

  test('events reach subscribers until unsubscribed', () => {
    const { client } = makeClient();
    const seen: unknown[] = [];
    const off = client.onEvent('e', (data) => seen.push(data));
    client.handleMessage({ channel: 'board', v: 1, event: 'e', data: 1 });
    off();
    client.handleMessage({ channel: 'board', v: 1, event: 'e', data: 2 });
    assert.deepStrictEqual(seen, [1]);
  });

  test('boardApi members exist only for listed features; frozen', () => {
    const { client } = makeClient();
    const full = createBoardApi({ boot, client, theme: new FakeTheme() });
    assert.strictEqual(full.version, '0.2.0');
    assert.strictEqual(full.host, 'vscode');
    assert.deepStrictEqual([...full.features], ['state', 'theme']);
    assert.ok(full.has('state') && full.has('theme') && !full.has('fs'));
    assert.ok(Object.isFrozen(full) && Object.isFrozen(full.state) && Object.isFrozen(full.theme));
    assert.strictEqual((full as unknown as { fs?: unknown }).fs, undefined);

    const none = createBoardApi({ boot: { ...boot, features: [] }, client, theme: new FakeTheme() });
    assert.strictEqual(none.state, undefined);
    assert.strictEqual(none.theme, undefined);
    assert.ok(!none.has('state'));
  });

  test('state calls map to RPC; found:false becomes undefined, null stays null', async () => {
    const { client, posted } = makeClient();
    const api = createBoardApi({ boot, client, theme: new FakeTheme() });
    const answer = (index: number, result: unknown) => client.handleMessage({ channel: 'board', v: 1, id: posted[index].id, result });
    const get = api.state!.get('k');
    answer(0, { found: false });
    assert.strictEqual(await get, undefined);
    const getNull = api.state!.get('k');
    answer(1, { found: true, value: null });
    assert.strictEqual(await getNull, null);
    const del = api.state!.delete('k');
    answer(2, { existed: true });
    assert.strictEqual(await del, true);
    const keys = api.state!.keys();
    answer(3, { keys: ['a'] });
    assert.deepStrictEqual(await keys, ['a']);
    const set = api.state!.set('k', 1);
    answer(4, {});
    await set;
    assert.deepStrictEqual(posted.map((m) => m.method), ['state.get', 'state.get', 'state.delete', 'state.keys', 'state.set']);
  });

  test('theme: sync kind, replay on subscribe, change events, unsubscribe', () => {
    const { client } = makeClient();
    const source = new FakeTheme();
    source.kind = undefined; // body not ready: falls back to the boot seed
    const theme = createBoardApi({ boot: { ...boot, themeKind: 'high-contrast' }, client, theme: source }).theme!;
    assert.strictEqual(theme.kind, 'high-contrast');
    source.kind = 'dark'; // body class takes over, wins over the seed
    assert.strictEqual(theme.kind, 'dark');

    const seen: ThemeKind[] = [];
    const off = theme.onChange((kind) => seen.push(kind));
    assert.deepStrictEqual(seen, ['dark']);
    source.change('light');
    source.change('light'); // no duplicate
    source.change('high-contrast-light');
    assert.deepStrictEqual(seen, ['dark', 'light', 'high-contrast-light']);
    assert.strictEqual(theme.kind, 'high-contrast-light');
    off();
    assert.strictEqual(source.subscribers, 0);
    source.change('dark');
    assert.deepStrictEqual(seen, ['dark', 'light', 'high-contrast-light']);
  });

  test('document member only with the feature; request shapes; events deliver, unsubscribe, ignore malformed', async () => {
    const { client, posted } = makeClient();
    assert.strictEqual(createBoardApi({ boot, client, theme: new FakeTheme() }).document, undefined);
    assert.ok(!createBoardApi({ boot, client, theme: new FakeTheme() }).has('document'));
    const api = createBoardApi({ boot: { ...boot, features: [...boot.features, 'document' as const] }, client, theme: new FakeTheme() });
    assert.ok(api.has('document') && api.document && Object.isFrozen(api.document));
    const answer = (index: number, result: unknown) => client.handleMessage({ channel: 'board', v: 1, id: posted[index].id, result });
    const text = api.document!.getText();
    answer(0, { text: 'a\nb' });
    assert.strictEqual(await text, 'a\nb');
    const set = api.document!.setText('x');
    answer(1, { changed: true, version: 3 });
    assert.deepStrictEqual(await set, { changed: true, version: 3 });
    const save = api.document!.save();
    answer(2, { saved: false });
    assert.strictEqual(await save, false);
    const info = api.document!.info();
    answer(3, { fileName: 'f' });
    assert.deepStrictEqual(await info, { fileName: 'f' });
    assert.deepStrictEqual(posted.map((m) => [m.method, m.params]), [
      ['document.getText', {}],
      ['document.setText', { text: 'x' }],
      ['document.save', {}],
      ['document.info', {}],
    ]);

    const changes: unknown[] = [];
    const dirty: boolean[] = [];
    const offChange = api.document!.onChange((c) => changes.push(c));
    const offDirty = api.document!.onDirtyChange((d) => dirty.push(d));
    const emit = (event: string, data: unknown) => client.handleMessage({ channel: 'board', v: 1, event, data });
    emit('document.change', { version: 2, reason: 'undo', text: 't' });
    emit('document.change', { version: 3, reason: 'edit', tooLarge: true });
    emit('document.change', { version: 'x', reason: 'edit', text: 't' });
    emit('document.change', { version: 4, reason: 'weird', text: 't' });
    emit('document.change', null);
    emit('document.dirty', { isDirty: true });
    emit('document.dirty', { isDirty: 'yes' });
    emit('document.dirty', undefined);
    assert.deepStrictEqual(changes, [{ version: 2, reason: 'undo', text: 't' }, { version: 3, reason: 'edit', tooLarge: true }]);
    assert.deepStrictEqual(dirty, [true]);
    offChange();
    offDirty();
    emit('document.change', { version: 5, reason: 'edit', text: 't' });
    emit('document.dirty', { isDirty: false });
    assert.strictEqual(changes.length, 2);
    assert.strictEqual(dirty.length, 1);
  });

  test('themeKindFromClasses', () => {
    assert.strictEqual(themeKindFromClasses('vscode-dark'), 'dark');
    assert.strictEqual(themeKindFromClasses('x vscode-light y'), 'light');
    assert.strictEqual(themeKindFromClasses('vscode-high-contrast'), 'high-contrast');
    assert.strictEqual(themeKindFromClasses('vscode-high-contrast vscode-high-contrast-light'), 'high-contrast-light');
    assert.strictEqual(themeKindFromClasses(''), undefined);
  });
});
