// The `persephone.fetch` handler: the gate is raised inside it with Persephone's text and no `boardCode`; modes are forwarded;
// failures are mapped to plain messages; null-body statuses; base64 option.
import * as assert from 'assert';
import type { MethodContext } from '../../bridge/bridgeMethods';
import { createPersephoneFetchMethods, type BoardFetchPort } from '../../bridge/persephoneFetchMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from '../../bridge/protocol';
import type { NetworkMode } from '../../network/fetchErrors';
import { FetchFailure, refusalFailure } from '../../network/fetchErrors';
import type { FetchRequest } from '../../network/fetchRequest';

const DENIED = 'permission-denied: "network" is not enabled in board-manifest.json';

function setup(result: () => Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }>, options: { bytesAsBase64?: boolean } = {}) {
  const seen: Array<{ request: FetchRequest; mode: NetworkMode }> = [];
  const cancelled: string[] = [];
  const port: BoardFetchPort = {
    fetchBinary: (request, mode) => {
      seen.push({ request, mode });
      return result();
    },
    cancel: (id) => {
      cancelled.push(id);
      return true;
    },
  };
  const methods = createPersephoneFetchMethods(port, options);
  const find = (name: string) => methods.find((method) => method.name === name)!;
  const fetch = (params: unknown, network: false | 'internet' | 'full') =>
    find(PERSEPHONE_METHODS.fetch).handler({ params, grant: { effective: { network } } } as unknown as MethodContext) as Promise<{ status: number; body: unknown; headers: unknown }>;
  return { methods, seen, cancelled, fetch, find };
}

const OK = async () => ({ status: 200, statusText: 'OK', headers: { a: 'b' }, body: Buffer.from([0, 1, 255]) });

async function failureOf(promise: Promise<unknown>): Promise<BridgeFailure> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof BridgeFailure, String(error));
    return error;
  }
  return assert.fail('expected a failure');
}

suite('persephone.fetch methods', () => {
  test('no method has requires', () => {
    assert.ok(setup(OK).methods.every((method) => method.requires === undefined));
  });

  test('network: false raises Persephone text inside the handler, with no boardCode', async () => {
    const env = setup(OK);
    const failed = await failureOf(env.fetch({ id: 'f1', url: 'http://e.test/' }, false));
    assert.strictEqual(failed.message, DENIED);
    assert.strictEqual(failed.boardCode, undefined);
    assert.strictEqual(env.seen.length, 0);
  });

  test('the effective mode is forwarded; the body is a typed array copy by default', async () => {
    const env = setup(OK);
    for (const mode of ['internet', 'full'] as const) {
      const answer = await env.fetch({ id: `f-${mode}`, url: 'http://e.test/' }, mode);
      assert.strictEqual(env.seen.at(-1)?.mode, mode);
      assert.ok(answer.body instanceof Uint8Array);
      assert.deepStrictEqual(Array.from(answer.body as Uint8Array), [0, 1, 255]);
    }
  });

  test('base64 option', async () => {
    const env = setup(OK, { bytesAsBase64: true });
    assert.strictEqual((await env.fetch({ id: 'f1', url: 'http://e.test/' }, 'full')).body, Buffer.from([0, 1, 255]).toString('base64'));
  });

  test('204, 205 and 304 carry a null body', async () => {
    for (const status of [204, 205, 304]) {
      const env = setup(async () => ({ status, statusText: '', headers: {}, body: Buffer.alloc(0) }));
      assert.strictEqual((await env.fetch({ id: 'f1', url: 'http://e.test/' }, 'full')).body, null);
    }
    const empty = setup(async () => ({ status: 200, statusText: '', headers: {}, body: Buffer.alloc(0) }));
    assert.strictEqual(((await empty.fetch({ id: 'f1', url: 'http://e.test/' }, 'full')).body as Uint8Array).length, 0);
  });

  test('failures become plain messages: refusal -> denial text, timeout, raw network text', async () => {
    const refused = setup(async () => {
      throw refusalFailure('loopback');
    });
    const denied = await failureOf(refused.fetch({ id: 'f1', url: 'http://127.0.0.1/' }, 'internet'));
    assert.strictEqual(denied.message, DENIED);
    assert.strictEqual(denied.boardCode, undefined);

    const timeout = setup(async () => {
      throw new FetchFailure('io-error', 'timed out', 'timed out');
    });
    assert.strictEqual((await failureOf(timeout.fetch({ id: 'f1', url: 'http://e.test/x', init: { timeout: 250 } }, 'full'))).message, 'Request timeout [250ms]: http://e.test/x');

    const raw = setup(async () => {
      throw new FetchFailure('io-error', 'connection refused', 'connection refused', undefined, 'connect ECONNREFUSED 127.0.0.1:1');
    });
    assert.strictEqual((await failureOf(raw.fetch({ id: 'f1', url: 'http://e.test/' }, 'full'))).message, 'connect ECONNREFUSED 127.0.0.1:1');
  });

  test('invalid params are named, plain messages', async () => {
    const env = setup(OK);
    assert.match((await failureOf(env.fetch({ id: 'f1', url: 'ftp://e.test/' }, 'full'))).message, /^persephone\.fetch\(\): only http: and https:/);
    assert.match((await failureOf(env.fetch({ id: 'f1', url: 'http://e.test/', init: { method: 'GET', body: 'x' } }, 'full'))).message, /GET requests cannot have a body/);
  });

  test('abort has no gate and cancels by id', async () => {
    const env = setup(OK);
    const result = await env.find(PERSEPHONE_METHODS.fetchAbort).handler({ params: { id: 'f9' } } as MethodContext);
    assert.deepStrictEqual(result, {});
    assert.deepStrictEqual(env.cancelled, ['f9']);
    await env.find(PERSEPHONE_METHODS.fetchAbort).handler({ params: null } as MethodContext);
    assert.deepStrictEqual(env.cancelled, ['f9']);
  });
});
