import * as assert from 'assert';
import { NO_TIMEOUT_MS, PERSEPHONE_METHODS, PERSEPHONE_WATCH_EVENT } from '../../../bridge/protocol';
import { base64ToBytes, bytesToBase64, toBytes } from '../../../webview/persephone/bytes';
import { createFilesApi } from '../../../webview/persephone/files-api';
import { shouldRouteLink } from '../../../webview/persephone/linkRouting';
import { makeDeps } from './helpers';

type Files = {
  readFile(path: string, options?: unknown): Promise<unknown>;
  writeFile(path: string, data: unknown, options?: unknown): Promise<void>;
  trashFile(path: string): Promise<void>;
  listFolder(path: string, options?: unknown): Promise<unknown>;
  watch(path: string, callback: unknown, options?: unknown): Promise<() => void>;
  getFileAccess(path: string): Promise<unknown>;
  openFileDialog(params?: unknown): Promise<unknown>;
  saveFileDialog(params?: unknown): Promise<unknown>;
  openFolderDialog(params?: unknown): Promise<unknown>;
  rememberFolder(path: string): Promise<unknown>;
  rememberFile(path: string): Promise<unknown>;
};

function setup() {
  const logged = { errors: [] as unknown[][], warns: [] as unknown[][] };
  const env = makeDeps({ log: { error: (...args: unknown[]) => void logged.errors.push(args), warn: (...args: unknown[]) => void logged.warns.push(args) } });
  const timeouts: Array<number | undefined> = [];
  const request = env.deps.client.request.bind(env.deps.client);
  env.deps.client.request = (method, params, options) => {
    timeouts.push(options?.timeoutMs);
    return request(method, params, options);
  };
  return { ...env, logged, timeouts, files: createFilesApi(env.deps).api as Files };
}

suite('persephone files api', () => {
  test('exactly the eleven file members', () => {
    assert.deepStrictEqual(
      Object.keys(setup().files).sort(),
      ['getFileAccess', 'listFolder', 'openFileDialog', 'openFolderDialog', 'readFile', 'rememberFile', 'rememberFolder', 'saveFileDialog', 'trashFile', 'watch', 'writeFile'],
    );
  });

  test('readFile decodes text, base64 and a real Uint8Array for binary; the wire carries the raw encoding', async () => {
    const { files, transport } = setup();
    const text = files.readFile('a.txt');
    assert.deepStrictEqual(transport.posted[0].params, { path: 'a.txt', encoding: undefined });
    transport.respond(transport.posted[0].id, { text: 'hi' });
    assert.strictEqual(await text, 'hi');
    const b64 = files.readFile('a', { encoding: 'base64' });
    transport.respond(transport.posted[1].id, { base64: 'aGk=' });
    assert.strictEqual(await b64, 'aGk=');
    const binary = files.readFile('a', { encoding: 'binary' });
    transport.respond(transport.posted[2].id, { base64: 'AP8H' });
    const bytes = (await binary) as Uint8Array;
    assert.ok(bytes instanceof Uint8Array);
    assert.deepStrictEqual([...bytes], [0, 255, 7]);
  });

  test('writeFile encodes string, Uint8Array, ArrayBuffer and typed-array views; invalid data is flagged for the host', async () => {
    const { files, transport } = setup();
    const sent = (): Record<string, unknown> => transport.posted[transport.posted.length - 1].params as Record<string, unknown>;
    const finish = async (promise: Promise<void>): Promise<void> => {
      transport.respond(transport.posted[transport.posted.length - 1].id, {});
      await promise;
    };
    await finish(files.writeFile('a', 'text'));
    assert.deepStrictEqual(sent(), { path: 'a', encoding: undefined, data: 'text' });
    await finish(files.writeFile('a', undefined));
    assert.deepStrictEqual(sent(), { path: 'a', encoding: undefined, data: undefined });
    await finish(files.writeFile('a', new Uint8Array([0, 255, 7]), { encoding: 'binary' }));
    assert.deepStrictEqual(sent(), { path: 'a', encoding: 'binary', data: 'AP8H' });
    await finish(files.writeFile('a', new Uint8Array([0, 255, 7]).buffer, { encoding: 'binary' }));
    assert.strictEqual(sent().data, 'AP8H');
    await finish(files.writeFile('a', new Uint16Array([1, 2]), { encoding: 'binary' }));
    assert.strictEqual(sent().data, bytesToBase64(new Uint8Array([1, 0, 2, 0])));
    await finish(files.writeFile('a', 'not bytes', { encoding: 'binary' }));
    assert.deepStrictEqual(sent(), { path: 'a', encoding: 'binary', binaryInvalid: true });
    await finish(files.writeFile('a', 5 as never));
    assert.deepStrictEqual(sent(), { path: 'a', encoding: undefined, dataInvalid: true });
  });

  test('defaults: dialogs and listFolder send {}; long calls wait without the default timeout', async () => {
    const { files, transport, timeouts } = setup();
    void files.openFileDialog().catch(() => undefined);
    void files.saveFileDialog().catch(() => undefined);
    void files.openFolderDialog(undefined).catch(() => undefined);
    void files.listFolder('.').catch(() => undefined);
    void files.getFileAccess('a').catch(() => undefined);
    void files.rememberFolder('/x').catch(() => undefined);
    void files.rememberFile('/x').catch(() => undefined);
    void files.trashFile('a').catch(() => undefined);
    assert.deepStrictEqual(transport.posted.map((request) => request.method), [
      PERSEPHONE_METHODS.openFileDialog, PERSEPHONE_METHODS.saveFileDialog, PERSEPHONE_METHODS.openFolderDialog, PERSEPHONE_METHODS.listFolder,
      PERSEPHONE_METHODS.getFileAccess, PERSEPHONE_METHODS.rememberFolder, PERSEPHONE_METHODS.rememberFile, PERSEPHONE_METHODS.trashFile,
    ]);
    assert.deepStrictEqual(transport.posted[0].params, { params: {} });
    assert.deepStrictEqual(transport.posted[3].params, { path: '.', options: {} });
    assert.deepStrictEqual(timeouts, [NO_TIMEOUT_MS, NO_TIMEOUT_MS, NO_TIMEOUT_MS, 120_000, undefined, NO_TIMEOUT_MS, NO_TIMEOUT_MS, undefined]);
  });

  test('dialog and remember results; cancel is undefined/false', async () => {
    const { files, transport } = setup();
    const open = files.openFileDialog({ title: 't' });
    transport.respond(transport.posted[0].id, { paths: ['/a'] });
    assert.deepStrictEqual(await open, ['/a']);
    const save = files.saveFileDialog();
    transport.respond(transport.posted[1].id, {});
    assert.strictEqual(await save, undefined);
    const remembered = files.rememberFile('/a');
    transport.respond(transport.posted[2].id, { remembered: true });
    assert.strictEqual(await remembered, true);
    const access = files.getFileAccess('a');
    transport.respond(transport.posted[3].id, { read: true });
    assert.deepStrictEqual(await access, { read: true, write: false });
  });

  test('host failures keep their code; plain ones have none', async () => {
    const { files, transport } = setup();
    const coded = files.readFile('x');
    transport.fail(transport.posted[0].id, 'not-found', 'ENOENT: nope', 'ENOENT');
    await assert.rejects(coded, (error: Error & { code?: string }) => error.code === 'ENOENT' && error.message === 'ENOENT: nope');
    const plain = files.readFile('x');
    transport.fail(transport.posted[1].id, 'io-error', 'plain');
    await assert.rejects(plain, (error: Error & { code?: string }) => error.code === undefined);
  });

  test('watch: id counter, callback map, unbatching, throwing callback logged, ended removes the entry', async () => {
    const { files, transport, logged } = setup();
    const received: unknown[] = [];
    const first = files.watch('a', (batch: unknown) => received.push(batch), { recursive: true });
    assert.deepStrictEqual(transport.posted[0].params, { watchId: 1, path: 'a', options: { recursive: true } });
    transport.respond(transport.posted[0].id, {});
    const dispose = await first;
    const second = files.watch('b', () => {
      throw new Error('boom');
    });
    assert.strictEqual((transport.posted[1].params as { watchId: number }).watchId, 2);
    transport.respond(transport.posted[1].id, {});
    await second;
    transport.event(PERSEPHONE_WATCH_EVENT, { watchId: 1, batch: { changes: [{ path: '/a/x', type: 'created' }] } });
    transport.event(PERSEPHONE_WATCH_EVENT, { watchId: 2, batch: { changes: [] } });
    transport.event(PERSEPHONE_WATCH_EVENT, { watchId: 99, batch: { changes: [] } });
    assert.deepStrictEqual(received, [{ changes: [{ path: '/a/x', type: 'created' }] }]);
    assert.deepStrictEqual(logged.errors, [['persephone.watch callback error:', 'boom']]);
    transport.event(PERSEPHONE_WATCH_EVENT, { watchId: 1, batch: { changes: [], ended: 'removed' } });
    transport.event(PERSEPHONE_WATCH_EVENT, { watchId: 1, batch: { changes: [{ path: '/a/y', type: 'created' }] } });
    assert.strictEqual(received.length, 2, 'nothing after ended');
    void dispose;
  });

  test('watch disposer is idempotent and an unwatch failure only warns', async () => {
    const { files, transport, logged } = setup();
    const watching = files.watch('a', () => undefined);
    transport.respond(transport.posted[0].id, {});
    const dispose = await watching;
    dispose();
    dispose();
    assert.strictEqual(transport.posted.length, 2);
    assert.deepStrictEqual(transport.posted[1], { ...transport.posted[1], method: PERSEPHONE_METHODS.unwatch, params: { watchId: 1 } });
    transport.fail(transport.posted[1].id, 'internal', 'gone');
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepStrictEqual(logged.warns, [['persephone.watch disposer failed:', 'gone']]);
  });

  test('watch failures free the callback; a non-function callback rejects coded invalid-argument without a request', async () => {
    const { files, transport } = setup();
    await assert.rejects(files.watch('a', 'nope' as never), (error: Error & { code?: string }) => error.code === 'invalid-argument' && error.message === 'persephone.watch() needs a callback function.');
    assert.strictEqual(transport.posted.length, 0);
    const watching = files.watch('a', () => undefined);
    transport.fail(transport.posted[0].id, 'not-found', 'The watch target does not exist.', 'not-found');
    await assert.rejects(watching, (error: Error & { code?: string }) => error.code === 'not-found');
  });
});

suite('persephone bytes and link routing', () => {
  test('base64 round trip: empty, small, 1 MiB', () => {
    for (const size of [0, 1, 2, 3, 1024 * 1024]) {
      const bytes = new Uint8Array(size).map((_, index) => (index * 31) % 256);
      assert.deepStrictEqual(base64ToBytes(bytesToBase64(bytes)), bytes, String(size));
    }
  });

  test('toBytes accepts Uint8Array, ArrayBuffer and views, nothing else', () => {
    assert.deepStrictEqual([...(toBytes(new Uint8Array([1, 2])) ?? [])], [1, 2]);
    assert.deepStrictEqual([...(toBytes(new Uint8Array([1, 2]).buffer) ?? [])], [1, 2]);
    assert.deepStrictEqual([...(toBytes(new DataView(new Uint8Array([4, 5, 6]).buffer, 1, 2)) ?? [])], [5, 6]);
    assert.strictEqual(toBytes('x'), undefined);
    assert.strictEqual(toBytes(null), undefined);
    assert.strictEqual(toBytes([1]), undefined);
  });

  test('links: external are routed; board://, javascript:, same-origin and #x are not', () => {
    const base = 'vscode-webview://abc/board/index.html';
    assert.ok(shouldRouteLink('https://example.com/a', base));
    assert.ok(shouldRouteLink('mailto:a@b.c', base));
    assert.ok(shouldRouteLink('file:///c:/x.txt', base));
    assert.ok(!shouldRouteLink('', base));
    assert.ok(!shouldRouteLink('board://x', base));
    assert.ok(!shouldRouteLink('javascript:void(0)', base));
    assert.ok(!shouldRouteLink('JavaScript:void(0)', base));
    assert.ok(!shouldRouteLink('vscode-webview://abc/board/other.html', base));
    assert.ok(!shouldRouteLink(`${base}#x`, base));
    assert.ok(shouldRouteLink('vscode-webview://other/x', base));
  });
});
