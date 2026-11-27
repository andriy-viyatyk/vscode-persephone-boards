import * as assert from 'assert';
import * as zlib from 'node:zlib';
import { BridgeFailure } from '../../bridge/protocol';
import { createCheckedLookup } from '../../network/checkedLookup';
import { performRequest, type HopResult } from '../../network/httpClient';
import { startServer, waitFor, type LocalServer } from '../helpers/localServer';

const CAP = 1000;

suite('httpClient', () => {
  let server: LocalServer | undefined;
  teardown(async () => {
    await server?.close();
    server = undefined;
  });

  function get(
    path: string,
    options: { method?: string; headers?: Record<string, string>; body?: string; maxBytes?: number; signal?: AbortSignal } = {},
  ): Promise<HopResult> {
    return performRequest(
      {
        url: new URL(path, server!.origin),
        method: options.method ?? 'GET',
        headers: options.headers ?? {},
        body: options.body === undefined ? undefined : Buffer.from(options.body),
      },
      {
        lookup: createCheckedLookup('full'),
        signal: options.signal ?? new AbortController().signal,
        maxBytes: options.maxBytes ?? CAP,
        userAgent: 'PersephoneBoards/test',
      },
    );
  }

  async function failure(promise: Promise<unknown>): Promise<BridgeFailure> {
    try {
      await promise;
    } catch (error) {
      return error instanceof BridgeFailure ? error : (assert.fail(`not a failure: ${String(error)}`) as never);
    }
    return assert.fail('expected a failure');
  }

  test('passes method, headers and body through; defaults user-agent and accept-encoding identity', async () => {
    server = await startServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ method: request.method, headers: request.headers, body: Buffer.concat(chunks).toString() }));
      });
    });
    const result = await get('/echo', { method: 'POST', headers: { authorization: 'Bearer t', 'x-custom': 'v' }, body: 'héllo' });
    const echoed = JSON.parse(result.bytes.toString());
    assert.strictEqual(echoed.method, 'POST');
    assert.strictEqual(echoed.body, 'héllo');
    assert.strictEqual(echoed.headers.authorization, 'Bearer t');
    assert.strictEqual(echoed.headers['x-custom'], 'v');
    assert.strictEqual(echoed.headers['user-agent'], 'PersephoneBoards/test');
    assert.strictEqual(echoed.headers['accept-encoding'], 'identity');
    assert.strictEqual(echoed.headers['content-length'], '6');
    assert.strictEqual(echoed.headers.host, `127.0.0.1:${server.port}`);
    const custom = JSON.parse((await get('/echo', { headers: { 'user-agent': 'mine' } })).bytes.toString());
    assert.strictEqual(custom.headers['user-agent'], 'mine');
  });

  test('status, status text, lower-cased headers; set-cookie dropped; duplicates joined', async () => {
    server = await startServer((_request, response) => {
      response.statusMessage = 'Teapot Time';
      response.writeHead(418, { 'Set-Cookie': ['a=1', 'b=2'], 'X-Multi': ['one', 'two'], 'Content-Type': 'text/plain' });
      response.end('short');
    });
    const result = await get('/');
    assert.strictEqual(result.status, 418);
    assert.strictEqual(result.statusText, 'Teapot Time');
    assert.strictEqual(result.headers['content-type'], 'text/plain');
    assert.strictEqual(result.headers['x-multi'], 'one, two');
    assert.ok(!('set-cookie' in result.headers));
    assert.strictEqual(result.bytes.toString(), 'short');
  });

  test('decodes gzip, deflate and br; an unknown encoding is io-error', async () => {
    const text = 'compressible '.repeat(20);
    server = await startServer((request, response) => {
      const encoding = request.url!.slice(1);
      const body =
        encoding === 'gzip' ? zlib.gzipSync(text) : encoding === 'deflate' ? zlib.deflateSync(text) : encoding === 'br' ? zlib.brotliCompressSync(text) : Buffer.from(text);
      response.writeHead(200, { 'content-encoding': encoding });
      response.end(body);
    });
    for (const encoding of ['gzip', 'deflate', 'br']) {
      assert.strictEqual((await get(`/${encoding}`, { maxBytes: 10_000 })).bytes.toString(), text, encoding);
    }
    const error = await failure(get('/zstd'));
    assert.strictEqual(error.code, 'io-error');
    assert.match(error.message, /content-encoding/);
  });

  test('size cap by declared content-length: limit-exceeded, body not read', async () => {
    server = await startServer((_request, response) => {
      response.writeHead(200, { 'content-length': String(CAP + 1) });
      response.end('x'.repeat(CAP + 1));
    });
    assert.strictEqual((await failure(get('/'))).code, 'limit-exceeded');
  });

  test('size cap by streaming without content-length: the connection is destroyed', async () => {
    let closedEarly = false;
    server = await startServer((_request, response) => {
      response.writeHead(200);
      const timer = setInterval(() => response.write('x'.repeat(500)), 5);
      response.on('close', () => {
        clearInterval(timer);
        closedEarly = !response.writableFinished;
      });
    });
    const error = await failure(get('/'));
    assert.strictEqual(error.code, 'limit-exceeded');
    assert.match(error.message, new RegExp(String(CAP)));
    await waitFor(() => closedEarly);
  });

  test('exact cap is fine and cap + 1 fails (chunked)', async () => {
    server = await startServer((request, response) => {
      const size = Number(request.url!.slice(1));
      response.writeHead(200);
      response.write('x'.repeat(size - 1));
      response.end('x');
    });
    assert.strictEqual((await get(`/${CAP}`)).bytes.length, CAP);
    assert.strictEqual((await failure(get(`/${CAP + 1}`))).code, 'limit-exceeded');
  });

  test('the cap counts decompressed bytes: a small gzip body inflating past it fails', async () => {
    const bomb = zlib.gzipSync('a'.repeat(100_000));
    assert.ok(bomb.length < CAP);
    server = await startServer((_request, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip', 'content-length': String(bomb.length) });
      response.end(bomb);
    });
    assert.strictEqual((await failure(get('/'))).code, 'limit-exceeded');
  });

  test('a redirect response is returned with its location and an empty body', async () => {
    server = await startServer((_request, response) => {
      response.writeHead(302, { location: '/next' });
      response.end('ignored body');
    });
    const result = await get('/');
    assert.strictEqual(result.status, 302);
    assert.strictEqual(result.location, '/next');
    assert.strictEqual(result.bytes.length, 0);
  });

  test('abort mid-body and the server closing early are failures', async () => {
    server = await startServer((request, response) => {
      response.writeHead(200, { 'content-length': '100' });
      response.write('partial');
      if (request.url === '/close') {
        setTimeout(() => response.socket?.destroy(), 20);
      }
    });
    const early = await failure(get('/close'));
    assert.strictEqual(early.code, 'io-error');
    const controller = new AbortController();
    const pending = get('/hang', { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(pending);
  });
});
