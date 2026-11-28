// `persephone.fetch` end to end below the webview (US-042): the real bridge, `FetchSession` and runner over a fake webview, against a
// loopback `http` server. The real-webview round trip is in src/test/bridge/persephoneProcessesNetwork.integration.test.ts.
import * as assert from 'assert';
import * as zlib from 'node:zlib';
import * as vscode from 'vscode';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { PERSEPHONE_MAX_RESPONSE_BYTES } from '../../network/networkLimits';
import { MutableGrant } from '../helpers/fakeGrant';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { startServer, type LocalServer } from '../helpers/localServer';
import { makeBoardEntry } from '../helpers/testPermissions';

const DENIED = 'permission-denied: "network" is not enabled in board-manifest.json';

interface Message {
  id?: number;
  result?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  error?: { code: string; message: string; boardCode?: string };
}

class FakeWebview {
  readonly sent: Message[] = [];
  private handler: ((message: unknown) => void) | undefined;
  private nextId = 1;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => (this.handler = undefined) };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as Message);
    return true;
  }
  fire(method: string, params?: unknown): void {
    this.handler?.({ channel: 'board', v: 1, id: this.nextId++, method, params });
  }
  async call(method: string, params?: unknown): Promise<Message> {
    const id = this.nextId++;
    this.handler?.({ channel: 'board', v: 1, id, method, params });
    for (let i = 0; i < 4000; i++) {
      const found = this.sent.find((message) => message.id === id);
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`no response to ${method}`);
  }
}

let counter = 0;

suite('persephone.fetch (integration, loopback server)', () => {
  let server: LocalServer | undefined;
  const grants = new MutableGrant(false, false, 'full');
  let disposables: Array<{ dispose(): void }> = [];

  const open = () => {
    const webview = new FakeWebview();
    const services: BridgeServices = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'dark', permissions: grants.permissions };
    const entry = makeBoardEntry('pfetch', { network: 'full' }, { folder: '/boards/pfetch', name: 'PFetch Board' });
    disposables.push(attachBoardBridge({ webview: webview as unknown as vscode.Webview }, entry, { kind: 'tab' }, services, { info: () => undefined, warn: () => undefined }, { extensionVersion: 'test' }));
    return webview;
  };
  const fetchVia = (webview: FakeWebview, path: string, init: Record<string, unknown> = {}, id = `pf${++counter}`) =>
    webview.call(PERSEPHONE_METHODS.fetch, { id, url: `${server!.origin}${path}`, init });

  setup(() => grants.set(false, false, 'full'));
  teardown(async () => {
    disposables.forEach((disposable) => disposable.dispose());
    disposables = [];
    await server?.close();
    server = undefined;
  });

  test('GET and POST carry bytes both ways; the answer has status, statusText, headers and a typed array body', async () => {
    const received: Buffer[] = [];
    server = await startServer((request, response) => {
      const parts: Buffer[] = [];
      request.on('data', (chunk: Buffer) => parts.push(chunk));
      request.on('end', () => {
        const body = Buffer.concat(parts);
        received.push(body);
        response.writeHead(201, 'Made', { 'content-type': 'application/x-test', 'x-method': request.method ?? '' }).end(body.length > 0 ? body : Buffer.from([0, 255, 128, 1]));
      });
    });
    const page = open();
    const get = await fetchVia(page, '/');
    assert.strictEqual(get.result.status, 201);
    assert.strictEqual(get.result.statusText, 'Made');
    assert.strictEqual(get.result.headers['x-method'], 'GET');
    assert.ok(get.result.body instanceof Uint8Array);
    assert.deepStrictEqual(Array.from(get.result.body as Uint8Array), [0, 255, 128, 1]);
    const bytes = Buffer.from([9, 0, 255, 254]);
    const post = await fetchVia(page, '/', { method: 'POST', bodyBase64: bytes.toString('base64') });
    assert.deepStrictEqual(received.at(-1), bytes);
    assert.deepStrictEqual(Array.from(post.result.body as Uint8Array), Array.from(bytes));
    const text = await fetchVia(page, '/', { method: 'PUT', body: 'hé' });
    assert.strictEqual(received.at(-1)?.toString('utf8'), 'hé');
    assert.strictEqual(text.result.status, 201);
  });

  test('a gzip body is delivered decoded; header duplicates are joined, set-cookie is hidden', async () => {
    server = await startServer((_request, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip', 'x-dup': ['a', 'b'], 'set-cookie': 'x=1' }).end(zlib.gzipSync(Buffer.from('zipped text')));
    });
    const answer = await fetchVia(open(), '/');
    assert.strictEqual(Buffer.from(answer.result.body as Uint8Array).toString(), 'zipped text');
    assert.strictEqual(answer.result.headers['x-dup'], 'a, b');
    assert.strictEqual(answer.result.headers['set-cookie'], undefined);
  });

  test('204 and 304 answer with a null body', async () => {
    server = await startServer((request, response) => response.writeHead(request.url === '/204' ? 204 : 304).end());
    const page = open();
    assert.strictEqual((await fetchVia(page, '/204')).result.body, null);
    const notModified = await fetchVia(page, '/304');
    assert.strictEqual(notModified.result.status, 304);
    assert.strictEqual(notModified.result.body, null);
  });

  test('redirects: a chain follows with maxRedirects 1 for one hop and fails for two; 0 fails at once; a 3xx without Location is an error', async () => {
    server = await startServer((request, response) => {
      if (request.url === '/a') {
        response.writeHead(302, { location: '/b' }).end();
      } else if (request.url === '/b') {
        response.writeHead(302, { location: '/c' }).end();
      } else if (request.url === '/single') {
        response.writeHead(302, { location: '/c' }).end();
      } else if (request.url === '/nolocation') {
        response.writeHead(302).end();
      } else {
        response.end('end');
      }
    });
    const page = open();
    assert.strictEqual(Buffer.from((await fetchVia(page, '/single', { maxRedirects: 1 })).result.body).toString(), 'end');
    assert.strictEqual((await fetchVia(page, '/a', { maxRedirects: 1 })).error?.message, 'Too many redirects');
    assert.strictEqual((await fetchVia(page, '/single', { maxRedirects: 0 })).error?.message, 'Too many redirects');
    assert.strictEqual(Buffer.from((await fetchVia(page, '/a')).result.body).toString(), 'end', 'the default allows five');
    const missing = await fetchVia(page, '/nolocation');
    assert.strictEqual(missing.error?.message, 'Redirect 302 without Location header');
    assert.strictEqual(missing.error?.boardCode, undefined);
  });

  test('the 16 MiB response cap: exactly the cap passes, one byte more fails with the named text', async function () {
    this.timeout(60000);
    server = await startServer((request, response) => response.end(Buffer.alloc(PERSEPHONE_MAX_RESPONSE_BYTES + (request.url === '/over' ? 1 : 0), 7)));
    const page = open();
    const ok = await fetchVia(page, '/exact');
    assert.strictEqual((ok.result.body as Uint8Array).length, PERSEPHONE_MAX_RESPONSE_BYTES);
    const over = await fetchVia(page, '/over');
    assert.strictEqual(over.error?.message, `Response body is larger than ${PERSEPHONE_MAX_RESPONSE_BYTES} bytes (VS Code limit).`);
  });

  test('abort mid-flight cancels the request on the host', async () => {
    let closed = false;
    server = await startServer((request) => {
      request.socket.on('close', () => (closed = true));
    });
    const page = open();
    const id = `pf-abort-${++counter}`;
    const pending = fetchVia(page, '/hang', { timeout: 30000 }, id);
    await new Promise((resolve) => setTimeout(resolve, 150));
    page.fire(PERSEPHONE_METHODS.fetchAbort, { id });
    const answer = await pending;
    assert.ok(answer.error, 'the host answers (the page already rejected with AbortError and ignores it)');
    assert.ok(await waitClosed(() => closed), 'the connection was closed');
  });

  test('a short timeout is "Request timeout [<ms>ms]: <url>"', async () => {
    server = await startServer(() => undefined);
    const answer = await fetchVia(open(), '/slow', { timeout: 150 });
    assert.strictEqual(answer.error?.message, `Request timeout [150ms]: ${server.origin}/slow`);
  });

  test('"internet" refuses loopback with the network denial text; network:false is the same text; both without boardCode', async () => {
    server = await startServer((_request, response) => response.end('secret'));
    const page = open();
    grants.set(false, false, 'internet');
    const refused = await fetchVia(page, '/');
    assert.deepStrictEqual(refused.error, { code: 'permission-denied', message: DENIED });
    grants.set(false, false, false);
    const off = await fetchVia(page, '/');
    assert.deepStrictEqual(off.error, { code: 'permission-denied', message: DENIED });
  });

  test('a refused connection is the raw Node text; invalid parameters are named, plain messages', async () => {
    server = await startServer((_request, response) => response.end('x'));
    const port = server.port;
    await server.close();
    server = undefined;
    const page = open();
    const refused = await page.call(PERSEPHONE_METHODS.fetch, { id: 'pf-r', url: `http://127.0.0.1:${port}/` });
    assert.match(refused.error?.message ?? '', /ECONNREFUSED/);
    const bad = await page.call(PERSEPHONE_METHODS.fetch, { id: 'pf-b', url: 'ftp://127.0.0.1/' });
    assert.match(bad.error?.message ?? '', /^persephone\.fetch\(\): only http: and https:/);
    const getBody = await page.call(PERSEPHONE_METHODS.fetch, { id: 'pf-g', url: 'http://127.0.0.1:1/', init: { body: 'x' } });
    assert.match(getBody.error?.message ?? '', /GET requests cannot have a body/);
  });
});

async function waitClosed(check: () => boolean): Promise<boolean> {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}
