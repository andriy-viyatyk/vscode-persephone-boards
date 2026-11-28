// `runFetch` as `window.persephone.fetch` uses it (US-042): per-request redirect limit, a 3xx without Location, raw bytes,
// the 16 MiB-style cap boundary. The `network.fetch` behaviour is covered by fetchRunner.test.ts.
import * as assert from 'assert';
import * as zlib from 'node:zlib';
import { FetchFailure } from '../../network/fetchErrors';
import { parseFetchRequest, type FetchRequest } from '../../network/fetchRequest';
import { runFetch } from '../../network/fetchRunner';
import { startServer, type LocalServer } from '../helpers/localServer';

suite('fetchRunner: window.persephone.fetch options', () => {
  let server: LocalServer | undefined;
  teardown(async () => {
    await server?.close();
    server = undefined;
  });
  const request = (path: string, extra: Partial<FetchRequest> = {}): FetchRequest => ({
    ...parseFetchRequest({ id: 'p1', url: new URL(path, server!.origin).href }, 'full'),
    ...extra,
  });
  const run = (path: string, extra: Partial<FetchRequest> = {}, binary = true) =>
    runFetch(request(path, extra), { mode: 'full', userAgent: 'PersephoneBoards/test', binary });
  async function failure(promise: Promise<unknown>): Promise<FetchFailure> {
    try {
      await promise;
    } catch (error) {
      return error instanceof FetchFailure ? error : (assert.fail(`not a fetch failure: ${String(error)}`) as never);
    }
    return assert.fail('expected a failure');
  }
  const chain = (hops: number) =>
    startServer((incoming, response) => {
      const step = Number(/\/h(\d+)/.exec(incoming.url ?? '')?.[1] ?? 0);
      if (step < hops) {
        response.writeHead(302, { location: `/h${step + 1}` }).end();
      } else {
        response.end('end');
      }
    });

  test('maxRedirects 0 refuses the first redirect; 2 allows two hops and refuses the third', async () => {
    server = await chain(1);
    const zero = await failure(run('/h0', { maxRedirects: 0 }));
    assert.strictEqual(zero.detail, 'Too many redirects');
    assert.strictEqual(zero.failureClass, 'too many redirects');
    await server.close();
    server = await chain(2);
    assert.strictEqual((await run('/h0', { maxRedirects: 2 })).hops, 2);
    await server.close();
    server = await chain(3);
    assert.strictEqual((await failure(run('/h0', { maxRedirects: 2 }))).detail, 'Too many redirects');
  });

  test('a 3xx without Location: an error in persephone (binary) mode, a plain response otherwise', async () => {
    server = await startServer((_incoming, response) => response.writeHead(302).end('body'));
    const failed = await failure(run('/'));
    assert.strictEqual(failed.detail, 'Redirect 302 without Location header');
    const plain = await run('/', {}, false);
    assert.strictEqual(plain.status, 302);
    assert.strictEqual(plain.body, 'body');
  });

  test('raw bytes are the undecoded response (binary, and a gzip body decoded by the client); binary mode skips the text decode', async () => {
    const binary = Buffer.from([0, 255, 254, 128, 10, 13]);
    server = await startServer((incoming, response) => {
      if (incoming.url === '/gzip') {
        response.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync(binary));
      } else {
        response.end(binary);
      }
    });
    const plain = await run('/bin');
    assert.deepStrictEqual(plain.raw, binary);
    assert.strictEqual(plain.body, '', 'no text decode in binary mode');
    assert.deepStrictEqual((await run('/gzip')).raw, binary);
    assert.strictEqual((await run('/bin', {}, false)).body.length > 0, true, 'the legacy mode still decodes');
  });

  test('the response cap boundary: exactly maxBytes passes, one more byte fails with the named text', async () => {
    server = await startServer((incoming, response) => response.end(Buffer.alloc(incoming.url === '/ok' ? 10 : 11, 1)));
    assert.strictEqual((await run('/ok', { maxBytes: 10 })).raw.length, 10);
    const failed = await failure(run('/over', { maxBytes: 10 }));
    assert.strictEqual(failed.detail, 'Response body is larger than 10 bytes (VS Code limit).');
    assert.strictEqual(failed.message, 'response is larger than 10 bytes');
  });
});
