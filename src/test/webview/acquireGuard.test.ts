import * as assert from 'assert';
import { ACQUIRE_RESERVED_MESSAGE, acquireAndLock, type AcquireHost } from '../../webview/acquireGuard';

suite('acquireGuard', () => {
  test('acquires once, then the global throws the clear message and cannot be reassigned', () => {
    let calls = 0;
    const api = { postMessage: () => undefined, getState: () => undefined, setState: () => undefined };
    const host: AcquireHost = {
      acquireVsCodeApi: () => {
        calls++;
        return api;
      },
    };
    assert.strictEqual(acquireAndLock(host), api);
    assert.strictEqual(calls, 1);
    assert.throws(() => host.acquireVsCodeApi?.(), { message: ACQUIRE_RESERVED_MESSAGE });
    assert.throws(() => {
      'use strict';
      host.acquireVsCodeApi = () => api;
    });
    assert.throws(() => Object.defineProperty(host, 'acquireVsCodeApi', { value: () => api }));
    assert.throws(() => host.acquireVsCodeApi?.(), { message: ACQUIRE_RESERVED_MESSAGE });
    assert.strictEqual(calls, 1);
  });

  test('throws when the API is missing', () => {
    assert.throws(() => acquireAndLock({}));
  });
});
