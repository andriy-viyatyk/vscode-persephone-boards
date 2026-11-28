import * as assert from 'assert';
import * as vscode from 'vscode';
import { DebugRequestError } from '../../debug/debugRequests';
import { PageRegistry } from '../../debug/pageRegistry';
import { FakeTimers } from '../agent/fakeTimers';
import { entries, hello, wireEntry } from '../helpers/debugMessages';
import { FakeDebugWebview } from '../helpers/fakeDebugWebview';
import { boardEntryAt, makeBoardFolder } from '../helpers/fakeWebview';

suite('PageRegistry', () => {
  const entryA = boardEntryAt(makeBoardFolder('reg-a'), 'board-a', 'Board A');
  const entryB = boardEntryAt(makeBoardFolder('reg-b'), 'board-b', 'Board B');

  function register(registry: PageRegistry, entry = entryA, extra: { visibility?: { readonly visible: boolean } } = {}) {
    const webview = new FakeDebugWebview();
    const page = registry.register({ entry, kind: 'tab', webview, reload: async () => undefined, ...extra });
    return { webview, page };
  }

  test('ids are p1, p2, never reused; list keeps registration order; forBoard filters', () => {
    const registry = new PageRegistry();
    const first = register(registry).page;
    const second = register(registry, entryB).page;
    assert.deepStrictEqual(registry.list().map((page) => page.id), ['p1', 'p2']);
    assert.deepStrictEqual(registry.forBoard(entryB.key).map((page) => page.id), ['p2']);
    first.dispose();
    const third = register(registry).page;
    assert.strictEqual(third.id, 'p3');
    assert.deepStrictEqual(registry.list().map((page) => page.id), ['p2', 'p3']);
    assert.strictEqual(registry.get('p1'), undefined);
    assert.strictEqual(registry.get('p2'), second);
    registry.dispose();
  });

  test('build is undefined until noteReload(build) and keeps the latest token; an empty token (the error page) reads as undefined', () => {
    const registry = new PageRegistry();
    const { page } = register(registry);
    assert.strictEqual(page.build, undefined);
    page.noteReload('0123456789abcdef');
    assert.strictEqual(page.build, '0123456789abcdef');
    page.noteReload('fedcba9876543210');
    assert.strictEqual(page.build, 'fedcba9876543210');
    page.noteReload('');
    assert.strictEqual(page.build, undefined);
    page.noteReload();
    assert.strictEqual(page.build, undefined);
    registry.dispose();
  });

  test('wasClosed tells a closed id from an unknown one, for the last 20 only', () => {
    const registry = new PageRegistry();
    for (let i = 0; i < 22; i++) {
      register(registry).page.dispose();
    }
    assert.strictEqual(registry.wasClosed('p22'), true);
    assert.strictEqual(registry.wasClosed('p3'), true);
    assert.strictEqual(registry.wasClosed('p2'), false);
    assert.strictEqual(registry.wasClosed('p99'), false);
    registry.dispose();
  });

  test('onDidChange fires on register and on dispose, once per dispose', () => {
    const registry = new PageRegistry();
    let fired = 0;
    registry.onDidChange(() => fired++);
    const { page } = register(registry);
    assert.strictEqual(fired, 1);
    page.dispose();
    page.dispose();
    assert.strictEqual(fired, 2);
    registry.dispose();
  });

  test('visible follows the owner, defaults to true, and is false when the owner throws', () => {
    const registry = new PageRegistry();
    const owner = { visible: true };
    const { page } = register(registry, entryA, { visibility: owner });
    assert.strictEqual(page.visible, true);
    owner.visible = false;
    assert.strictEqual(page.visible, false);
    const throwing = {
      get visible(): boolean {
        throw new Error('Webview is disposed');
      },
    };
    assert.strictEqual(register(registry, entryA, { visibility: throwing }).page.visible, false);
    assert.strictEqual(register(registry).page.visible, true);
    registry.dispose();
  });

  test('a page carries its identity, loaded state and read results', () => {
    const registry = new PageRegistry();
    const file = vscode.Uri.file('/x/y.txt');
    const webview = new FakeDebugWebview();
    const page = registry.register({ entry: entryA, kind: 'editor', file, slot: undefined, webview, reload: async () => undefined });
    assert.strictEqual(page.kind, 'editor');
    assert.strictEqual(page.file, file);
    assert.strictEqual(page.entry, entryA);
    assert.strictEqual(page.loaded, false);
    webview.emit(hello('L1'));
    webview.emit(entries('L1', [wireEntry('hi')]));
    page.recordBridgeError({ method: 'fs.readText', code: 'permission-denied', message: 'not granted' });
    page.recordBridgeError({ method: 'fs.readText', code: 'not-found', message: 'gone' });
    const result = page.read();
    assert.strictEqual(result.loaded, true);
    assert.deepStrictEqual(result.entries.map((e) => [e.kind, e.level, e.text]), [
      ['console', 'log', 'hi'],
      ['bridge', 'error', 'persephone fs.readText: permission-denied: not granted'],
      ['bridge', 'warn', 'persephone fs.readText: not-found: gone'],
    ]);
    registry.dispose();
  });

  test('disposing a page rejects its pending request with page-closed; registry dispose disposes pages', async () => {
    const timers = new FakeTimers();
    const registry = new PageRegistry({ timers });
    const { page, webview } = register(registry);
    webview.emit(hello('L1'));
    const pending = page.request('ping');
    page.dispose();
    await assert.rejects(pending, (error: DebugRequestError) => error.code === 'page-closed');
    register(registry);
    register(registry);
    registry.dispose();
    assert.strictEqual(registry.list().length, 0);
  });
});
