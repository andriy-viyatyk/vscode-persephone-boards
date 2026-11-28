// The page half of `persephone.fetch`: every init rule and its error class, body conversion, the answer timeout, abort, the
// null-body statuses and a real `Response` round trip (Node's global `Response`, as in the webview).
import * as assert from 'assert';
import { PERSEPHONE_METHODS } from '../../../bridge/protocol';
import { ANSWER_GRACE_MS, answerTimeoutMs, createFetchWire, type FetchDom } from '../../../webview/persephone/fetchWire';
import { makeClient } from './helpers';

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class FakeSignal {
  aborted = false;
  private listeners = new Set<() => void>();
  addEventListener(_type: 'abort', listener: () => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'abort', listener: () => void): void {
    this.listeners.delete(listener);
  }
  get listenerCount(): number {
    return this.listeners.size;
  }
  abort(): void {
    this.aborted = true;
    [...this.listeners].forEach((listener) => listener());
  }
}

const realDom: FetchDom = {
  createResponse: (head, body) => new Response(body as ConstructorParameters<typeof Response>[0], head),
  createAbortError: () => new DOMException('The fetch was aborted.', 'AbortError'),
  isBlob: (value) => value instanceof Blob,
  readBlob: (blob) => (blob as Blob).arrayBuffer(),
};

function build(timeoutMs = 50) {
  const transport = makeClient(timeoutMs);
  const fetch = createFetchWire({ client: transport.client, dom: realDom });
  const requests = () => transport.posted.filter((message) => message.method === PERSEPHONE_METHODS.fetch);
  const aborts = () => transport.posted.filter((message) => message.method === PERSEPHONE_METHODS.fetchAbort);
  return { transport, fetch, requests, aborts };
}

async function rejection(promise: Promise<unknown>): Promise<Error & { code?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  return assert.fail('expected a rejection');
}

suite('persephone.fetch (page wire)', () => {
  test('a non-string url is a page-side TypeError', async () => {
    const { fetch, requests } = build();
    const error = await rejection(fetch(42));
    assert.ok(error instanceof TypeError);
    assert.strictEqual(error.message, 'persephone.fetch() requires a URL string.');
    assert.strictEqual(requests().length, 0);
  });

  test('init: unknown keys, bad headers, bad tor/proxy types are plain Errors (not TypeError)', async () => {
    const { fetch } = build();
    const cases: Array<[unknown, string]> = [
      [{ cache: 'no-store' }, 'persephone.fetch() does not support init.cache.'],
      [{ credentials: 'include' }, 'persephone.fetch() does not support init.credentials.'],
      [{ headers: { a: 1 } }, 'persephone.fetch() init.headers must be a string record.'],
      [{ headers: [] }, 'persephone.fetch() init.headers must be a string record.'],
      [{ tor: 'yes' }, 'persephone.fetch() init.tor must be a boolean.'],
      [{ proxy: 5 }, 'persephone.fetch() init.proxy must be a string.'],
      [null, 'persephone.fetch() init must be an object.'],
    ];
    for (const [init, message] of cases) {
      const error = await rejection(fetch('http://e.test/', init));
      assert.strictEqual(error.constructor, Error, message);
      assert.strictEqual(error.message, message);
    }
  });

  test('tor, a non-empty proxy and rejectUnauthorized:false are TypeErrors; their neutral values are accepted and ignored', async () => {
    const { fetch, requests } = build();
    for (const key of ['tor', 'proxy', 'rejectUnauthorized'] as const) {
      const init = { tor: { tor: true }, proxy: { proxy: 'http://p:1' }, rejectUnauthorized: { rejectUnauthorized: false } }[key];
      const error = await rejection(fetch('http://e.test/', init));
      assert.ok(error instanceof TypeError);
      assert.strictEqual(error.message, `persephone.fetch() init.${key} is not supported in VS Code.`);
    }
    assert.strictEqual(requests().length, 0);
    void fetch('http://e.test/', { tor: false, proxy: '', rejectUnauthorized: true });
    await flush();
    assert.strictEqual(requests().length, 1);
    assert.deepStrictEqual(requests()[0].params, { id: (requests()[0].params as { id: string }).id, url: 'http://e.test/', init: {} });
  });

  test('wire init carries method, headers, timeout, maxRedirects and a string body as is', async () => {
    const { fetch, requests } = build();
    void fetch('http://e.test/x', { method: 'POST', headers: { a: 'b' }, body: 'text', timeout: 1000, maxRedirects: 1 });
    await flush();
    const { init } = requests()[0].params as { init: unknown };
    assert.deepStrictEqual(init, { method: 'POST', headers: { a: 'b' }, body: 'text', timeout: 1000, maxRedirects: 1 });
  });

  test('bodies: ArrayBuffer, a view with offset, a Blob and a typed array are sent as base64; other types are silently dropped', async () => {
    const { fetch, requests } = build();
    const backing = new Uint8Array([9, 1, 2, 3, 9]);
    void fetch('http://e.test/', { method: 'POST', body: new Uint8Array([7, 8]).buffer });
    void fetch('http://e.test/', { method: 'POST', body: backing.subarray(1, 4) });
    void fetch('http://e.test/', { method: 'POST', body: new Blob([new Uint8Array([5, 6])]) });
    void fetch('http://e.test/', { method: 'POST', body: new DataView(new Uint8Array([4, 4]).buffer) });
    for (const dropped of [42, { a: 1 }, true, new URLSearchParams('a=1'), null]) {
      void fetch('http://e.test/', { method: 'POST', body: dropped });
    }
    await flush();
    await flush();
    const bodies = requests().map((message) => (message.params as { init: { body?: string; bodyBase64?: string } }).init);
    const b64 = (...values: number[]) => Buffer.from(values).toString('base64');
    const converted = bodies.filter((init) => init.bodyBase64 !== undefined).map((init) => init.bodyBase64);
    assert.deepStrictEqual(converted.sort(), [b64(1, 2, 3), b64(4, 4), b64(5, 6), b64(7, 8)].sort());
    const dropped = bodies.filter((init) => init.bodyBase64 === undefined);
    assert.strictEqual(dropped.length, 5);
    assert.ok(dropped.every((init) => init.body === undefined));
    assert.strictEqual(bodies.length, 9);
  });

  test('the answer timeout is the clamped request timeout plus 5 seconds', () => {
    assert.strictEqual(ANSWER_GRACE_MS, 5000);
    assert.strictEqual(answerTimeoutMs(undefined), 35_000);
    assert.strictEqual(answerTimeoutMs(1000), 6000);
    assert.strictEqual(answerTimeoutMs(0), 5001);
    assert.strictEqual(answerTimeoutMs(1e9), 125_000);
    assert.strictEqual(answerTimeoutMs('x'), 35_000);
  });

  test('a host failure is a plain Error with the host message (denial, limit, raw network text); no code', async () => {
    const { fetch, requests, transport } = build();
    const call = fetch('http://127.0.0.1/');
    await flush();
    transport.fail(requests()[0].id, 'permission-denied', 'permission-denied: "network" is not enabled in board-manifest.json');
    const error = await rejection(call);
    assert.strictEqual(error.constructor, Error);
    assert.strictEqual(error.code, undefined);
    assert.strictEqual(error.message, 'permission-denied: "network" is not enabled in board-manifest.json');
  });

  test('a response: status, statusText, headers, binary body round trip, url "" and redirected false', async () => {
    const { fetch, requests, transport } = build();
    const call = fetch('http://e.test/bin');
    await flush();
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    transport.respond(requests()[0].id, { status: 201, statusText: 'Created', headers: { 'content-type': 'application/octet-stream', 'x-a': 'b, c' }, body: bytes });
    const response = (await call) as Response;
    assert.strictEqual(response.status, 201);
    assert.strictEqual(response.statusText, 'Created');
    assert.strictEqual(response.headers.get('x-a'), 'b, c');
    assert.strictEqual(response.url, '');
    assert.strictEqual(response.redirected, false);
    assert.deepStrictEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  });

  test('a base64 body decodes the same; an empty body is a legal empty ArrayBuffer', async () => {
    const { fetch, requests, transport } = build();
    const call = fetch('http://e.test/');
    await flush();
    transport.respond(requests()[0].id, { status: 200, statusText: 'OK', headers: {}, body: Buffer.from([1, 2]).toString('base64') });
    assert.deepStrictEqual(new Uint8Array(await ((await call) as Response).arrayBuffer()), new Uint8Array([1, 2]));
    const empty = fetch('http://e.test/');
    await flush();
    transport.respond(requests()[1].id, { status: 200, statusText: 'OK', headers: {}, body: new Uint8Array(0) });
    assert.strictEqual((await ((await empty) as Response).arrayBuffer()).byteLength, 0);
  });

  test('204, 205 and 304 build a Response with a null body (the constructor would throw otherwise)', async () => {
    const { fetch, requests, transport } = build();
    let index = 0;
    for (const status of [204, 205, 304]) {
      const call = fetch('http://e.test/');
      await flush();
      transport.respond(requests()[index++].id, { status, statusText: 'x', headers: {}, body: null });
      const response = (await call) as Response;
      assert.strictEqual(response.status, status);
      assert.strictEqual(response.body, null);
    }
  });

  test('abort before the call: AbortError, nothing sent', async () => {
    const { fetch, requests } = build();
    const signal = new FakeSignal();
    signal.abort();
    const error = await rejection(fetch('http://e.test/', { signal }));
    assert.strictEqual(error.name, 'AbortError');
    assert.strictEqual(error.message, 'The fetch was aborted.');
    assert.strictEqual(requests().length, 0);
  });

  test('abort during the conversion of a Blob: AbortError, nothing sent', async () => {
    const { fetch, requests } = build();
    const signal = new FakeSignal();
    const call = fetch('http://e.test/', { method: 'POST', body: new Blob([new Uint8Array(4)]), signal });
    signal.abort();
    assert.strictEqual((await rejection(call)).name, 'AbortError');
    assert.strictEqual(requests().length, 0);
  });

  test('abort in flight: fetch.abort is fired, AbortError at once, the late answer is swallowed; the listener is removed after a normal answer', async () => {
    const { fetch, requests, aborts, transport } = build();
    const signal = new FakeSignal();
    const call = fetch('http://e.test/', { signal });
    await flush();
    const { id } = requests()[0].params as { id: string };
    signal.abort();
    assert.strictEqual((await rejection(call)).name, 'AbortError');
    assert.deepStrictEqual(aborts()[0].params, { id });
    transport.respond(requests()[0].id, { status: 200, statusText: 'OK', headers: {}, body: new Uint8Array(1) }); // late: ignored, no throw

    const second = new FakeSignal();
    const normal = fetch('http://e.test/', { signal: second });
    await flush();
    transport.respond(requests()[1].id, { status: 200, statusText: 'OK', headers: {}, body: new Uint8Array(0) });
    await normal;
    assert.strictEqual(second.listenerCount, 0);
    second.abort(); // after the answer: nothing happens
    assert.strictEqual(aborts().length, 1);
  });
});
