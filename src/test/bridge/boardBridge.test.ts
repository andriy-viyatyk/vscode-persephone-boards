import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import { BoardBridge, type BridgeWebview } from '../../bridge/boardBridge';
import { BoardStateStore } from '../../bridge/boardStateStore';
import { BRIDGE_METHODS, type BridgeMethod, type BridgeServices } from '../../bridge/bridgeMethods';
import { BridgeFailure, type BridgeResponse } from '../../bridge/protocol';
import { FakeMemento } from '../helpers/fakeMemento';
import { createTestPermissions, makeBoardEntry, type TestPermissions } from '../helpers/testPermissions';
import { createFakeSettings } from '../helpers/fakeSettings';

class FakeWebview implements BridgeWebview {
  readonly sent: BridgeResponse[] = [];
  listeners = 0;
  private handler: ((message: unknown) => void) | undefined;
  onDidReceiveMessage: vscode.Event<unknown> = (listener) => {
    this.listeners++;
    this.handler = listener as (message: unknown) => void;
    return {
      dispose: () => {
        this.listeners--;
        this.handler = undefined;
      },
    };
  };
  async postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message as BridgeResponse);
    return true;
  }
  receive(message: unknown): void {
    this.handler?.(message);
  }
  async settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

const makeEntry = (id: string, permissions: unknown = {}): BoardEntry => makeBoardEntry(id, permissions);

const request = (id: number, method: string, params?: unknown) => ({ channel: 'board', v: 1, id, method, params });

suite('BoardBridge dispatcher', () => {
  const warnings: string[] = [];
  const log = { info: () => undefined, warn: (message: string) => warnings.push(message) };
  let services: BridgeServices;
  let perms: TestPermissions;
  let webview: FakeWebview;

  setup(() => {
    warnings.length = 0;
    perms = createTestPermissions();
    services = { state: new BoardStateStore(new FakeMemento()), settings: createFakeSettings(), themeKind: () => 'light', permissions: perms.service };
    webview = new FakeWebview();
  });

  const bridge = (methods: readonly BridgeMethod[] = BRIDGE_METHODS, entry = makeEntry('b')) =>
    new BoardBridge(webview, entry, methods, services, log);

  test('hello answers an empty object (the page-start signal)', async () => {
    bridge();
    webview.receive(request(1, 'hello', {}));
    await webview.settle();
    assert.deepStrictEqual(webview.sent, [{ channel: 'board', v: 1, id: 1, result: {} }]);
  });

  test('exactly one response per request, state round trip', async () => {
    bridge();
    webview.receive(request(1, 'state.set', { key: 'k', value: { a: 1 } }));
    webview.receive(request(2, 'state.get', { key: 'k' }));
    webview.receive(request(3, 'state.get', { key: 'missing' }));
    webview.receive(request(4, 'state.keys'));
    webview.receive(request(5, 'state.delete', { key: 'k' }));
    await webview.settle();
    const byId = new Map(webview.sent.map((response) => [response.id, response]));
    assert.strictEqual(webview.sent.length, 5);
    assert.deepStrictEqual(byId.get(2)?.result, { found: true, value: { a: 1 } });
    assert.deepStrictEqual(byId.get(3)?.result, { found: false });
    assert.deepStrictEqual(byId.get(4)?.result, { keys: ['k'] });
    assert.deepStrictEqual(byId.get(5)?.result, { existed: true });
  });

  test('unknown method', async () => {
    bridge();
    webview.receive(request(1, 'nope'));
    webview.receive(request(2, 'toString'));
    await webview.settle();
    assert.deepStrictEqual(webview.sent.map((r) => r.error?.code), ['unknown-method', 'unknown-method']);
  });

  test('a failure with a Persephone boardCode passes it through; a plain failure has no boardCode field', async () => {
    const coded: BridgeMethod = { name: 'x.coded', handler: () => { throw new BridgeFailure('io-error', 'locked', 'board-vars-unavailable'); } };
    const plain: BridgeMethod = { name: 'x.plain', handler: () => { throw new BridgeFailure('invalid-params', 'bad'); } };
    bridge([coded, plain]);
    webview.receive(request(1, 'x.coded'));
    webview.receive(request(2, 'x.plain'));
    await webview.settle();
    const byId = new Map(webview.sent.map((response) => [response.id, response]));
    assert.deepStrictEqual(byId.get(1)?.error, { code: 'io-error', message: 'locked', boardCode: 'board-vars-unavailable' });
    assert.deepStrictEqual(byId.get(2)?.error, { code: 'invalid-params', message: 'bad' });
  });

  test('hostile params are rejected host-side', async () => {
    bridge();
    const hostile: unknown[] = [null, 5, 'x', [], { key: 5 }, { key: '' }, { key: 'a'.repeat(300) }, { key: 'k' }];
    hostile.forEach((params, i) => webview.receive(request(i + 1, 'state.set', params)));
    await webview.settle();
    assert.strictEqual(webview.sent.length, hostile.length);
    assert.ok(webview.sent.every((r) => r.error && ['invalid-params', 'limit-exceeded'].includes(r.error.code)));
  });

  suite('requires', () => {
    const guarded: BridgeMethod = { name: 'secret', requires: 'execute', handler: ({ grant }) => `ok:${grant.state}` };

    const callSecret = async (entry: BoardEntry): Promise<BridgeResponse> => {
      const target = new FakeWebview();
      const instance = new BoardBridge(target, entry, [guarded], services, log);
      target.receive(request(1, 'secret'));
      await target.settle();
      instance.dispose();
      return target.sent[0];
    };

    test('not requested: the manifest does not ask for it', async () => {
      const response = await callSecret(makeEntry('plain', {}));
      assert.strictEqual(response.error?.code, 'permission-denied');
      assert.match(response.error?.message ?? '', /needs "execute", which the manifest does not request/);
      const noManifest = await callSecret({ ...makeEntry('none'), manifest: undefined });
      assert.strictEqual(noManifest.error?.code, 'permission-denied');
      assert.match(noManifest.error?.message ?? '', /does not request/);
    });

    test('requested but not granted', async () => {
      const response = await callSecret(makeEntry('asks', { execute: true }));
      assert.strictEqual(response.error?.code, 'permission-denied');
      assert.match(response.error?.message ?? '', /which was not granted/);
    });

    test('granted: the handler runs and receives the grant', async () => {
      const entry = makeEntry('granted', { execute: true });
      perms.answers.prompt = true;
      await perms.service.ensure(entry, 'ask');
      const response = await callSecret(entry);
      assert.strictEqual(response.result, 'ok:granted');
    });

    test('denied for this session', async () => {
      const entry = makeEntry('denied', { execute: true });
      await perms.service.ensure(entry, 'ask');
      const response = await callSecret(entry);
      assert.match(response.error?.message ?? '', /denied for this session/);
      assert.match(response.error?.message ?? '', /Reset Board Permissions/);
    });

    test('restricted: a workspace board in an untrusted workspace', async () => {
      perms.trust.trusted = false;
      const entry = makeBoardEntry('ws', { execute: true }, { source: 'workspace' });
      perms.answers.prompt = true;
      await perms.service.ensure(entry, 'ask');
      assert.strictEqual(perms.prompts.length, 0);
      const response = await callSecret(entry);
      assert.match(response.error?.message ?? '', /Restricted Mode/);
    });

    test('revoked while open: the check is live between two calls', async () => {
      const entry = makeEntry('live', { execute: true });
      perms.answers.prompt = true;
      await perms.service.ensure(entry, 'ask');
      const target = new FakeWebview();
      new BoardBridge(target, entry, [guarded], services, log);
      target.receive(request(1, 'secret'));
      await target.settle();
      assert.strictEqual(target.sent[0].result, 'ok:granted');
      await perms.service.reset(entry);
      target.receive(request(2, 'secret'));
      await target.settle();
      assert.strictEqual(target.sent[1].error?.code, 'permission-denied');
    });
  });

  test('thrown errors map to internal with a sanitised message', async () => {
    bridge([{ name: 'boom', handler: () => { throw new Error('secret path C:\\x'); } }]);
    webview.receive(request(1, 'boom'));
    await webview.settle();
    assert.deepStrictEqual(webview.sent[0].error, { code: 'internal', message: 'internal error' });
    assert.ok(warnings.some((w) => w.includes('secret path')));
  });

  test('onError receives the code and message of every error answer, never the params, and nothing on success', async () => {
    const errors: unknown[] = [];
    const order: string[] = [];
    const guarded: BridgeMethod = { name: 'secret', requires: 'execute', handler: () => 'ran' };
    const boom: BridgeMethod = {
      name: 'boom',
      handler: () => {
        throw new Error('hidden detail');
      },
    };
    new BoardBridge(webview, makeEntry('plain'), [...BRIDGE_METHODS, guarded, boom], services, log, {
      onPageStart: () => order.push('start'),
      onError: (info) => {
        errors.push(info);
        order.push('error');
      },
    });
    webview.receive(request(1, 'hello', { clientVersion: '0.4.0' }));
    webview.receive(request(2, 'secret', { token: 'SECRET-PARAM' }));
    webview.receive(request(3, 'nope', { token: 'SECRET-PARAM' }));
    webview.receive(request(4, 'state.set', { key: 5, token: 'SECRET-PARAM' }));
    webview.receive(request(5, 'boom', { token: 'SECRET-PARAM' }));
    await webview.settle();
    assert.deepStrictEqual(order, ['start', 'error', 'error', 'error', 'error']);
    const infos = errors as { method: string; code: string; message: string }[];
    assert.deepStrictEqual(
      infos.map((info) => [info.method, info.code]).sort(),
      [
        ['boom', 'internal'],
        ['nope', 'unknown-method'],
        ['secret', 'permission-denied'],
        ['state.set', 'invalid-params'],
      ],
    );
    assert.strictEqual(infos.find((info) => info.method === 'boom')?.message, 'internal error');
    assert.ok(infos.every((info) => Object.keys(info).sort().join() === 'code,message,method'));
    assert.ok(!JSON.stringify(errors).includes('SECRET-PARAM'));
    assert.ok(!JSON.stringify(errors).includes('hidden detail'));
  });

  test('a throwing onError does not stop the answer', async () => {
    new BoardBridge(webview, makeEntry('plain'), BRIDGE_METHODS, services, log, {
      onError: () => {
        throw new Error('observer failed');
      },
    });
    webview.receive(request(1, 'nope'));
    await webview.settle();
    assert.strictEqual(webview.sent[0].error?.code, 'unknown-method');
  });

  test('malformed messages are ignored without a response', async () => {
    bridge();
    for (const message of [null, undefined, 'x', 5, {}, { channel: 'board' }, { channel: 'board', v: 1, id: 'a', method: 'hello' }, { channel: 'x', v: 1, id: 1, method: 'hello' }, { channel: 'board', v: 1, id: 1, result: {} }]) {
      webview.receive(message);
    }
    await webview.settle();
    assert.strictEqual(webview.sent.length, 0);
  });

  test('dispose unsubscribes and stops responses', async () => {
    const instance = bridge();
    assert.strictEqual(webview.listeners, 1);
    instance.dispose();
    assert.strictEqual(webview.listeners, 0);
    instance.post('x');
    await webview.settle();
    assert.strictEqual(webview.sent.length, 0);
  });

  test('post sends an event envelope', async () => {
    const instance = bridge();
    instance.post('ping', { a: 1 });
    await webview.settle();
    assert.deepStrictEqual(webview.sent[0], { channel: 'board', v: 1, event: 'ping', data: { a: 1 } } as unknown as BridgeResponse);
  });
});
