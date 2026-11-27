// Pure logic (no DOM access): acquire the VS Code API once, then make `acquireVsCodeApi` throw a clear error.

export interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

export interface AcquireHost {
  acquireVsCodeApi?: () => VsCodeApi;
}

export const ACQUIRE_RESERVED_MESSAGE = 'boards use window.boardApi; acquireVsCodeApi is reserved by the host';

/** Acquire the API from `host` (callable once per document) and lock `host.acquireVsCodeApi` to a throwing stub. */
export function acquireAndLock(host: AcquireHost): VsCodeApi {
  const acquire = host.acquireVsCodeApi;
  if (typeof acquire !== 'function') {
    throw new Error('acquireVsCodeApi is not available in this document');
  }
  const api = acquire();
  Object.defineProperty(host, 'acquireVsCodeApi', {
    value: (): never => {
      throw new Error(ACQUIRE_RESERVED_MESSAGE);
    },
    writable: false,
    configurable: false,
    enumerable: false,
  });
  return api;
}
