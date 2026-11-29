// `persephone.execute` / `executeNode` / `getJobs` / `fetch` in a real BoardHost and a real webview (US-042). The fixture boards
// report through `persephone.storage.set('__report', ...)` into a store the test reads (the pattern of persephoneCore.integration).
// This is also the measurement of binary `postMessage`: host -> page output chunks and response bodies travel as `Uint8Array`
// (`HOST_BYTES_AS_BASE64 = false`); if typed arrays did not survive the webview boundary the byte-exact checks below fail and the
// flag in `src/bridge/protocol.ts` must be flipped. Page -> host binary is base64 (US-041: webview messages are JSON only).
import * as assert from 'assert';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BoardRegistry } from '../../board/boardRegistry';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import { HOST_BYTES_AS_BASE64 } from '../../bridge/protocol';
import { boardDataPath } from '../../execute/boardDataPath';
import { ProcessRegistry } from '../../execute/processRegistry';
import { attachBoardBridge } from '../../host/boardBridgeAttach';
import { BoardHost } from '../../host/boardHost';
import { createPersephoneBootFragment } from '../../host/persephoneBootFragment';
import { fixtureEnvironment } from '../helpers/fixtureEnvironment';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions } from '../helpers/testPermissions';

const FIXTURES = path.resolve(__dirname, '../../../test-fixtures/boards');
const log = { info: () => undefined, warn: () => undefined };

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 90000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out waiting for the board');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

suite('window.persephone processes and network in a real webview', () => {
  let registry: BoardRegistry;
  let host: BoardHost;
  let store: BoardStateStore;
  let globalDir: string;
  let server: http.Server;
  let origin: string;
  const processes = new ProcessRegistry();

  const report = async (name: string, prepare?: (entryId: string) => Promise<void>): Promise<{ entryId: string; report: Record<string, any> }> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const entry = registry.list().find((candidate) => candidate.name === name);
    assert.ok(entry, name);
    await prepare?.(entry.id);
    await host.open(entry);
    const value = await waitFor(async () => {
      const found = await store.get(entry.id, '__report');
      return found.found ? found.value : undefined;
    });
    return { entryId: entry.id, report: value as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };

  suiteSetup(async () => {
    globalDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pboards-pproc-')));
    registry = new BoardRegistry(
      fixtureEnvironment([path.join(FIXTURES, 'persephone-exec'), path.join(FIXTURES, 'persephone-fetch')], path.join(globalDir, 'global')),
      log,
    );
    await registry.refresh();
    store = new BoardStateStore(new FakeMemento());
    const test = createTestPermissions();
    test.answers.prompt = true;
    const permissions = test.service;
    const services: BridgeServices = { state: store, settings: createFakeSettings(), themeKind: () => 'dark', permissions };
    const bootFragment = createPersephoneBootFragment({ language: () => 'en', themeKind: () => 'dark', log: { warn: () => undefined } });
    const extension = vscode.extensions.getExtension('andriy-viyatyk.persephone-boards');
    assert.ok(extension);
    host = new BoardHost(
      registry,
      extension.extensionUri,
      log,
      {
        themeKind: () => 'dark',
        beforeLoad: (entry, hostContext) => permissions.ensure(entry, hostContext.mode ?? 'ask'),
        headFragments: async (entry) => [await bootFragment(entry)],
        attach: (panel, entry, hostContext) => attachBoardBridge(panel, entry, hostContext, services, log, { processes, boardDataRoot: globalDir }),
      },
      false,
    );
    server = http.createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://x');
      if (url.pathname === '/bin') {
        const total = Number(url.searchParams.get('n'));
        const bytes = Buffer.alloc(total);
        for (let i = 0; i < total; i++) {
          bytes[i] = (i * 7) % 256;
        }
        response.writeHead(200, { 'content-type': 'application/x-test', 'content-length': String(total) }).end(bytes);
      } else if (url.pathname === '/echo-sum') {
        const parts: Buffer[] = [];
        request.on('data', (chunk: Buffer) => parts.push(chunk));
        request.on('end', () => {
          const body = Buffer.concat(parts);
          response.writeHead(200, { 'content-type': 'application/json' }).end(
            JSON.stringify({ length: body.length, sha: crypto.createHash('sha256').update(body).digest('hex'), board: request.headers['x-board'] ?? null }),
          );
        });
      } else if (url.pathname === '/none') {
        response.writeHead(204).end();
      } else if (url.pathname === '/headers') {
        response.writeHead(200, { 'x-dup': ['a', 'b'], 'set-cookie': 'x=1' }).end('h');
      }
      // '/hang' never answers
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  suiteTeardown(async () => {
    processes.killAll({ sync: true });
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    host.dispose();
    registry.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      fs.rmSync(globalDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // a just-killed process may still hold the folder on Windows; the OS temp cleanup takes it
    }
  });

  test('execute: binary output, stdin, env, getJobs, kill and 24 MiB through the acknowledging page', async function () {
    this.timeout(120000);
    const { entryId, report: result } = await report('Fixture Persephone Exec');
    assert.strictEqual(result.failure, undefined, String(result.failure));
    assert.deepStrictEqual(result.members, { execute: 'function', executeNode: 'function', getJobs: 'function', setBoardBusy: 'function', getBoardBusy: 'function' });
    assert.strictEqual(
      HOST_BYTES_AS_BASE64,
      false,
      'typed arrays are the default: if the byte-exact checks below fail, flip HOST_BYTES_AS_BASE64 in src/bridge/protocol.ts',
    );
    assert.deepStrictEqual(result.binary, { length: 70000, intact: true }, 'output bytes are intact (host -> page binary postMessage works)');
    assert.strictEqual(result.stdin, '6869' + '0001feff', 'text and bytes written to stdin arrive intact (page -> host base64)');
    assert.strictEqual(result.env.data, boardDataPath(globalDir, entryId), 'PERSEPHONE_BOARD_DATA overrides the caller value');
    assert.strictEqual(result.env.runAsNode, '1');
    assert.strictEqual(result.env.noWarnings, '1');
    assert.deepStrictEqual(result.env.internal, [], 'inherited VSCODE_* / ELECTRON_* are absent');
    assert.strictEqual(result.env.own, 'mine');
    const fixture = path.join(FIXTURES, 'persephone-exec');
    assert.strictEqual(path.resolve(result.env.cwd).toLowerCase(), path.resolve(fixture).toLowerCase(), 'default cwd is the board folder');
    assert.strictEqual(path.resolve(result.envCwd).toLowerCase(), path.resolve(fixture, 'scripts').toLowerCase(), 'a relative cwd resolves against the board folder');
    assert.strictEqual(result.shell, 'hello');
    assert.match(result.missing, /^Node script not found: .*nope\.js$/);
    assert.deepStrictEqual(result.jobs, [{ id: true, name: 'sleeper', keys: ['command', 'endStdin', 'jobId', 'kill', 'name', 'write'] }]);
    assert.strictEqual(result.killed.signalType === 'object' || result.killed.signalType === 'string', true);
    assert.strictEqual(result.jobsAfter, 0);
    assert.deepStrictEqual(result.flood, { received: 24 * 1024 * 1024, wrong: 0 }, '24 MiB arrive lossless and in order');
  });

  test('fetch: binary bodies both ways, 204, headers, errors and abort', async function () {
    this.timeout(120000);
    const { report: result } = await report('Fixture Persephone Fetch', async (entryId) => {
      await store.set(entryId, 'origin', origin);
    });
    assert.strictEqual(result.failure, undefined, String(result.failure));
    assert.strictEqual(result.member, 'function');
    assert.deepStrictEqual(result.binary, {
      status: 200,
      statusText: 'OK',
      type: 'application/x-test',
      length: 3145728,
      intact: true,
      url: '',
      redirected: false,
      ok: true,
    });
    const source = Buffer.alloc(100000);
    for (let i = 0; i < source.length; i++) {
      source[i] = (i * 3) % 256;
    }
    const sent = source.subarray(10, 90010);
    assert.deepStrictEqual(result.post, { length: 90000, sha: crypto.createHash('sha256').update(sent).digest('hex'), board: 'yes' });
    assert.deepStrictEqual(result.postText, { length: Buffer.byteLength('héllo'), sha: crypto.createHash('sha256').update('héllo').digest('hex'), board: null });
    assert.strictEqual(result.postDropped.length, 0, 'a wrong-typed body is dropped silently');
    assert.deepStrictEqual(result.none, { status: 204, body: true });
    assert.deepStrictEqual(result.headers, { dup: 'a, b', cookie: null });
    assert.deepStrictEqual(result.refused, { name: 'Error', code: true, text: true });
    assert.deepStrictEqual(result.badUrl, { type: true, message: 'persephone.fetch() requires a URL string.' });
    assert.deepStrictEqual(result.badInit, { type: false, name: 'Error', message: 'persephone.fetch() does not support init.cache.' });
    assert.strictEqual(result.abort, 'AbortError');
  });
});
