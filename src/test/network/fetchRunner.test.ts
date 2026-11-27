import * as assert from 'assert';
import { BridgeFailure } from '../../bridge/protocol';
import { createCheckedLookup, type LookupFunction } from '../../network/checkedLookup';
import { REFUSAL_MESSAGE, type NetworkMode } from '../../network/fetchErrors';
import { parseFetchRequest } from '../../network/fetchRequest';
import { runFetch } from '../../network/fetchRunner';
import { MAX_REDIRECTS } from '../../network/networkLimits';
import { startServer, waitFor, type LocalServer } from '../helpers/localServer';

suite('fetchRunner', () => {
  let server: LocalServer | undefined;
  teardown(async () => {
    await server?.close();
    server = undefined;
  });

  const start = (path: string, mode: NetworkMode, extra: Record<string, unknown> = {}, base = server!.origin) =>
    parseFetchRequest({ id: 'n1', url: new URL(path, base).href, ...extra }, mode);
  const run = (path: string, mode: NetworkMode = 'full', extra: Record<string, unknown> = {}, lookup?: LookupFunction) =>
    runFetch(start(path, mode, extra), { mode, userAgent: 'PersephoneBoards/test', lookup });

  async function failure(promise: Promise<unknown>): Promise<BridgeFailure> {
    try {
      await promise;
    } catch (error) {
      return error instanceof BridgeFailure ? error : (assert.fail(`not a failure: ${String(error)}`) as never);
    }
    return assert.fail('expected a failure');
  }

  test('a plain response', async () => {
    server = await startServer((_request, response) => response.end('hello'));
    const result = await run('/');
    assert.strictEqual(result.status, 200);
    assert.strictEqual(result.body, 'hello');
    assert.strictEqual(result.redirected, false);
    assert.strictEqual(result.url, `${server.origin}/`);
    assert.strictEqual(result.bytes, 5);
  });

  test('BOM is stripped and invalid UTF-8 is replaced', async () => {
    server = await startServer((request, response) =>
      response.end(request.url === '/bom' ? Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69]) : Buffer.from([0x61, 0xff, 0x62])),
    );
    assert.strictEqual((await run('/bom')).body, 'hi');
    assert.strictEqual((await run('/bad')).body, 'a�b');
  });

  test('follows /r1 -> /r2 -> /ok; redirected and the final url', async () => {
    server = await startServer((request, response) => {
      if (request.url === '/r1') {
        response.writeHead(302, { location: '/r2' }).end();
      } else if (request.url === '/r2') {
        response.writeHead(301, { location: `${server!.origin}/ok?x=1` }).end();
      } else {
        response.end('done');
      }
    });
    const result = await run('/r1');
    assert.strictEqual(result.body, 'done');
    assert.strictEqual(result.redirected, true);
    assert.strictEqual(result.hops, 2);
    assert.strictEqual(result.url, `${server.origin}/ok?x=1`);
  });

  test('a 3xx without Location is the response', async () => {
    server = await startServer((_request, response) => response.writeHead(302).end('no place to go'));
    const result = await run('/');
    assert.strictEqual(result.status, 302);
    assert.strictEqual(result.body, 'no place to go');
    assert.strictEqual(result.redirected, false);
  });

  test('303 turns POST into GET; 307 keeps method and body', async () => {
    const seen: string[] = [];
    server = await startServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        if (request.url === '/see-other') {
          response.writeHead(303, { location: '/final' }).end();
        } else if (request.url === '/temporary') {
          response.writeHead(307, { location: '/final' }).end();
        } else {
          seen.push(`${request.method}:${Buffer.concat(chunks).toString()}`);
          response.end('ok');
        }
      });
    });
    await run('/see-other', 'full', { method: 'POST', body: 'payload' });
    await run('/temporary', 'full', { method: 'POST', body: 'payload' });
    assert.deepStrictEqual(seen, ['GET:', 'POST:payload']);
  });

  test('MAX_REDIRECTS followed, one more is io-error "too many redirects"', async () => {
    let hits = 0;
    server = await startServer((request, response) => {
      hits += 1;
      const n = Number(request.url!.slice(1));
      if (n > 0) {
        response.writeHead(302, { location: `/${n - 1}` }).end();
      } else {
        response.end('end');
      }
    });
    assert.strictEqual((await run(`/${MAX_REDIRECTS}`)).body, 'end');
    hits = 0;
    const error = await failure(run(`/${MAX_REDIRECTS + 1}`));
    assert.strictEqual(error.code, 'io-error');
    assert.strictEqual(error.message, 'too many redirects');
    assert.strictEqual(hits, MAX_REDIRECTS + 1);
  });

  test('a redirect loop ends with too many redirects', async () => {
    server = await startServer((_request, response) => response.writeHead(302, { location: '/loop' }).end());
    assert.strictEqual((await failure(run('/loop'))).message, 'too many redirects');
  });

  test('a redirect with credentials or to an unsupported scheme is refused', async () => {
    server = await startServer((request, response) =>
      response.writeHead(302, { location: request.url === '/cred' ? 'http://u:p@127.0.0.1:1/' : 'ftp://example.com/' }).end(),
    );
    assert.strictEqual((await failure(run('/cred'))).code, 'io-error');
    assert.strictEqual((await failure(run('/scheme'))).code, 'permission-denied');
  });

  test('internet: a literal loopback URL is refused before any connection; full reaches it', async () => {
    server = await startServer((_request, response) => response.end('secret'));
    const error = await failure(run('/', 'internet'));
    assert.strictEqual(error.code, 'permission-denied');
    assert.strictEqual(error.message, REFUSAL_MESSAGE);
    assert.ok(!/127\.0\.0\.1/.test(error.message));
    assert.strictEqual(server.connections(), 0);
    assert.strictEqual((await run('/', 'full')).body, 'secret');
  });

  test('internet: a name that resolves to loopback (the system lookup) is refused with no connection', async () => {
    server = await startServer((_request, response) => response.end('secret'));
    const request = parseFetchRequest({ id: 'n1', url: `http://localhost:${server.port}/` }, 'internet');
    const error = await failure(runFetch(request, { mode: 'internet', userAgent: 'x' }));
    assert.strictEqual(error.code, 'permission-denied');
    assert.strictEqual(server.connections(), 0);
  });

  test('internet: a redirect to a refused address is refused at that hop (injected resolver)', async () => {
    server = await startServer((_request, response) => {
      // "a.test": public, redirects to "b.test" (private)
      response.writeHead(302, { location: `http://b.test:${server!.port}/secret` }).end();
    });
    const resolve = async (hostname: string) => (hostname === 'a.test' ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '10.0.0.5', family: 4 }]);
    const inner = createCheckedLookup('internet', resolve);
    // The check is the production one; only the final connect target is moved to the local server.
    const lookup: LookupFunction = (hostname, options, callback) =>
      inner(hostname, options, (error: unknown, ...rest: unknown[]) => {
        if (error) {
          callback(error);
        } else if (Array.isArray(rest[0])) {
          callback(null, [{ address: '127.0.0.1', family: 4 }]);
        } else {
          callback(null, '127.0.0.1', 4);
        }
      });
    const request = parseFetchRequest({ id: 'n1', url: `http://a.test:${server.port}/start` }, 'internet');
    const error = await failure(runFetch(request, { mode: 'internet', userAgent: 'x', lookup }));
    assert.strictEqual(error.code, 'permission-denied');
    assert.strictEqual(server.connections(), 1, 'only the first hop connected');
  });

  test('internet: a redirect to a literal 127.0.0.1 is refused; the same redirect works under full', async () => {
    let target: LocalServer | undefined;
    try {
      target = await startServer((_request, response) => response.end('inside'));
      server = await startServer((_request, response) => response.writeHead(302, { location: `${target!.origin}/` }).end());
      const resolve = async () => [{ address: '93.184.216.34', family: 4 }];
      const inner = createCheckedLookup('internet', resolve);
      const lookup: LookupFunction = (hostname, options, callback) =>
        inner(hostname, options, (error: unknown, ...rest: unknown[]) =>
          error ? callback(error) : Array.isArray(rest[0]) ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4),
        );
      const request = parseFetchRequest({ id: 'n1', url: `http://a.test:${server.port}/` }, 'internet');
      const error = await failure(runFetch(request, { mode: 'internet', userAgent: 'x', lookup }));
      assert.strictEqual(error.code, 'permission-denied');
      assert.strictEqual(target.connections(), 0);
      assert.strictEqual((await run('/', 'full')).body, 'inside');
    } finally {
      await target?.close();
    }
  });

  test('the total timeout spans hops and a stalled server is io-error "timed out"', async () => {
    server = await startServer((request, response) => {
      if (request.url === '/slow-redirect') {
        setTimeout(() => response.writeHead(302, { location: '/slow-redirect2' }).end(), 120);
      } else if (request.url === '/slow-redirect2') {
        setTimeout(() => response.writeHead(302, { location: '/slow-redirect3' }).end(), 120);
      } else if (request.url === '/slow-redirect3') {
        setTimeout(() => response.end('late'), 120);
      }
      // '/hang' never answers
    });
    const hang = await failure(run('/hang', 'full', { timeoutMs: 100 }));
    assert.strictEqual(hang.code, 'io-error');
    assert.strictEqual(hang.message, 'timed out');
    // each hop alone is shorter than the timeout; together they are not
    const spans = await failure(run('/slow-redirect', 'full', { timeoutMs: 250 }));
    assert.strictEqual(spans.message, 'timed out');
  });

  test('an external abort is io-error "cancelled"', async () => {
    server = await startServer(() => undefined);
    const controller = new AbortController();
    const pending = runFetch(start('/hang', 'full'), { mode: 'full', userAgent: 'x', signal: controller.signal });
    await waitFor(() => server!.connections() === 1);
    controller.abort();
    assert.strictEqual((await failure(pending)).message, 'cancelled');
    const already = new AbortController();
    already.abort();
    assert.strictEqual((await failure(runFetch(start('/hang', 'full'), { mode: 'full', userAgent: 'x', signal: already.signal }))).message, 'cancelled');
  });

  test('connection refused, and the response cap, map to fixed failures', async () => {
    server = await startServer((_request, response) => response.end('x'.repeat(100)));
    const refused = parseFetchRequest({ id: 'n1', url: 'http://127.0.0.1:1/' }, 'full');
    const error = await failure(runFetch(refused, { mode: 'full', userAgent: 'x' }));
    assert.strictEqual(error.code, 'io-error');
    assert.strictEqual(error.message, 'connection refused');
    assert.strictEqual((await failure(run('/', 'full', { maxBytes: 10 }))).code, 'limit-exceeded');
  });
});
