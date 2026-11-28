// Host half of `persephone.call`: driven through the real `BoardBridge` envelope, the real `PermissionService` and a fake `BoardCallPort`.
import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { BoardCallPort, BoardCallRequest } from '../../agent/boardCall';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import type { BridgeServices } from '../../bridge/bridgeMethods';
import {
  CALL_ARGS_AND_VALUE_MESSAGE,
  CALL_HOST_UNAVAILABLE_MESSAGE,
  CALL_NOT_PERMITTED_MESSAGE,
  createPersephoneCallMethods,
  MAX_CALL_ARGS_BYTES,
  MAX_CALL_PATH_LENGTH,
} from '../../bridge/persephoneCallMethods';
import type { BridgeResponse } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';
import { createFakeSettings } from '../helpers/fakeSettings';
import { createTestPermissions, makeBoardEntry, type TestPermissions } from '../helpers/testPermissions';

class FakeWebview implements BridgeWebview {
  readonly sent: BridgeResponse[] = [];
  private handler: ((message: unknown) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.handler = listener as (message: unknown) => void;
    return { dispose: () => undefined };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as BridgeResponse);
    return true;
  }
  receive(message: unknown): void {
    this.handler?.(message);
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

suite('persephone.call host method', () => {
  let perms: TestPermissions;
  let services: BridgeServices;
  let calls: Array<{ boardId: string; request: BoardCallRequest }>;
  let port: BoardCallPort | undefined;
  let reply: () => unknown;
  const warnings: string[] = [];

  setup(() => {
    perms = createTestPermissions();
    services = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'light', permissions: perms.service };
    calls = [];
    reply = () => 14;
    port = {
      call: async (boardId, request) => {
        calls.push({ boardId, request });
        return reply();
      },
    };
    warnings.length = 0;
  });

  /** Sends one `persephone.call` through a fresh bridge and returns the answer. */
  async function send(entry = makeBoardEntry('b', { appScripting: true }), ...rest: [unknown?]): Promise<BridgeResponse> {
    const params = rest.length > 0 ? rest[0] : { request: { path: 'settings["editor.fontSize"]' } };
    const webview = new FakeWebview();
    const bridge = new BoardBridge(webview, entry, createPersephoneCallMethods(() => port), services, { info: () => undefined, warn: (m) => warnings.push(m) });
    webview.receive({ channel: 'board', v: 1, id: 1, method: 'persephone.call', params });
    await settle();
    bridge.dispose();
    assert.strictEqual(webview.sent.length, 1);
    return webview.sent[0];
  }
  const grantIt = async (entry = makeBoardEntry('b', { appScripting: true })) => {
    perms.answers.prompt = true;
    await perms.service.ensure(entry, 'ask');
    return entry;
  };

  test('granted: the value is the answer and the port gets the validated request and the board id', async () => {
    const entry = await grantIt();
    const response = await send(entry, { request: { path: 'leaf.x', args: [1, 'a'], maxLength: 50, timeoutMs: 2000, extra: 'dropped' } });
    assert.deepStrictEqual(response.result, 14);
    assert.strictEqual(response.error, undefined);
    assert.deepStrictEqual(calls, [{ boardId: 'b', request: { path: 'leaf.x', args: [1, 'a'], maxLength: 50, timeoutMs: 2000 } }]);
    reply = () => ({ a: [1, null] });
    assert.deepStrictEqual((await send(entry, { request: { path: 'p', value: { v: 1 } } })).result, { a: [1, null] });
    assert.deepStrictEqual(calls[1].request, { path: 'p', value: { v: 1 } });
  });

  test('the manifest does not request it: Persephone\'s exact permission-denied text, no work done', async () => {
    const response = await send(makeBoardEntry('plain', {}));
    assert.deepStrictEqual(response.error, { code: 'permission-denied', message: 'permission-denied: "appScripting" is not enabled in board-manifest.json' });
    const other = await send(makeBoardEntry('other', { execute: true }));
    assert.strictEqual(other.error?.message, 'permission-denied: "appScripting" is not enabled in board-manifest.json');
    assert.strictEqual(calls.length, 0);
  });

  test('requested but not granted, denied this session, or Restricted Mode: the not-permitted text', async () => {
    const asked = makeBoardEntry('asked', { appScripting: true });
    assert.deepStrictEqual((await send(asked)).error, { code: 'permission-denied', message: CALL_NOT_PERMITTED_MESSAGE });
    perms.answers.prompt = false;
    await perms.service.ensure(asked, 'ask');
    assert.strictEqual(perms.service.effective(asked).state, 'denied');
    assert.strictEqual((await send(asked)).error?.message, CALL_NOT_PERMITTED_MESSAGE);
    const workspace = makeBoardEntry('ws', { appScripting: true }, { source: 'workspace' });
    perms.trust.trusted = false;
    assert.strictEqual(perms.service.effective(workspace).state, 'restricted');
    assert.strictEqual((await send(workspace)).error?.message, CALL_NOT_PERMITTED_MESSAGE);
    assert.strictEqual(calls.length, 0);
    assert.deepStrictEqual(warnings, []);
  });

  test('a grant is read live: revoking blocks the next call of an open board', async () => {
    const entry = await grantIt();
    const webview = new FakeWebview();
    const bridge = new BoardBridge(webview, entry, createPersephoneCallMethods(() => port), services, { info: () => undefined, warn: () => undefined });
    const ask = async (id: number): Promise<BridgeResponse> => {
      webview.receive({ channel: 'board', v: 1, id, method: 'persephone.call', params: { request: { path: 'a' } } });
      await settle();
      return webview.sent.find((response) => response.id === id) as BridgeResponse;
    };
    assert.strictEqual((await ask(1)).result, 14);
    await perms.service.reset(entry);
    assert.strictEqual((await ask(2)).error?.message, CALL_NOT_PERMITTED_MESSAGE);
    bridge.dispose();
  });

  test('a grant made for another request (execute only) does not allow appScripting', async () => {
    perms.answers.prompt = true;
    const before = makeBoardEntry('b', { execute: true });
    await perms.service.ensure(before, 'ask');
    const after = makeBoardEntry('b', { execute: true, appScripting: true });
    assert.strictEqual(perms.service.effective(after).state, 'ungranted');
    assert.strictEqual((await send(after)).error?.message, CALL_NOT_PERMITTED_MESSAGE);
  });

  test('malformed requests never reach the port and never answer "internal error"', async () => {
    const entry = await grantIt();
    const cases: Array<[unknown, string]> = [
      [undefined, 'Invalid board call request.'],
      [null, 'Invalid board call request.'],
      [5, 'Invalid board call request.'],
      [[], 'Invalid board call request.'],
      [{}, 'Invalid board call request.'],
      [{ request: null }, 'Invalid board call request.'],
      [{ request: 'x' }, 'Invalid board call request.'],
      [{ request: [] }, 'Invalid board call request.'],
      [{ request: {} }, 'persephone.call() needs a non-empty path.'],
      [{ request: { path: '' } }, 'persephone.call() needs a non-empty path.'],
      [{ request: { path: 5 } }, 'persephone.call() needs a non-empty path.'],
      [{ request: { path: 'a'.repeat(MAX_CALL_PATH_LENGTH + 1) } }, `persephone.call() path cannot exceed ${MAX_CALL_PATH_LENGTH} characters.`],
      [{ request: { path: 'a', args: 'x' } }, 'persephone.call() options.args must be an array.'],
      [{ request: { path: 'a', args: { length: 0 } } }, 'persephone.call() options.args must be an array.'],
      [{ request: { path: 'a', args: ['x'.repeat(MAX_CALL_ARGS_BYTES)] } }, `persephone.call() options.args cannot exceed ${MAX_CALL_ARGS_BYTES} bytes.`],
      [{ request: { path: 'a', value: 'x'.repeat(MAX_CALL_ARGS_BYTES) } }, `persephone.call() options.value cannot exceed ${MAX_CALL_ARGS_BYTES} bytes.`],
      [{ request: { path: 'a', args: [], value: 1 } }, CALL_ARGS_AND_VALUE_MESSAGE],
      [{ request: { path: 'a', maxLength: 0 } }, 'persephone.call() options.maxLength must be a positive integer.'],
      [{ request: { path: 'a', maxLength: 1.5 } }, 'persephone.call() options.maxLength must be a positive integer.'],
      [{ request: { path: 'a', maxLength: '5' } }, 'persephone.call() options.maxLength must be a positive integer.'],
      [{ request: { path: 'a', maxLength: Number.MAX_SAFE_INTEGER + 2 } }, 'persephone.call() options.maxLength must be a positive integer.'],
      [{ request: { path: 'a', timeoutMs: 0 } }, 'Board call timeoutMs must be a positive integer.'],
      [{ request: { path: 'a', timeoutMs: -1 } }, 'Board call timeoutMs must be a positive integer.'],
      [{ request: { path: 'a', timeoutMs: 1.5 } }, 'Board call timeoutMs must be a positive integer.'],
      [{ request: { path: 'a', timeoutMs: '5' } }, 'Board call timeoutMs must be a positive integer.'],
    ];
    for (const [params, message] of cases) {
      const response = await send(entry, params);
      assert.deepStrictEqual(response.error, { code: 'invalid-params', message }, JSON.stringify(params)?.slice(0, 80));
    }
    assert.strictEqual(calls.length, 0);
    assert.deepStrictEqual(warnings, []);
  });

  test('a port failure keeps its text as the bridge message (no internal error); a non-Error is stringified', async () => {
    const entry = await grantIt();
    port = {
      call: async () => {
        throw new Error('Request timed out.');
      },
    };
    const timedOut = await send(entry);
    assert.deepStrictEqual(timedOut.error, { code: 'internal', message: 'Request timed out.' });
    port = {
      call: () => Promise.reject('plain text'),
    };
    assert.strictEqual((await send(entry)).error?.message, 'plain text');
    assert.deepStrictEqual(warnings, []);
  });

  test('no port yet (the tree is built after the panels): Persephone host is unavailable.', async () => {
    const entry = await grantIt();
    port = undefined;
    assert.deepStrictEqual((await send(entry)).error, { code: 'internal', message: CALL_HOST_UNAVAILABLE_MESSAGE });
  });
});
