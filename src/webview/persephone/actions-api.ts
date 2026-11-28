// `persephone.notify`, `openRawLink`, `openContent` and `call` (contract 2.1, 2.3 and US-054), ports of the matching members of Persephone's
// `board-shim/bridge-actions-api.ts`. DOM-free.
import { PERSEPHONE_CALL_GUARD_MS, PERSEPHONE_METHODS } from '../../bridge/protocol';
import { BoardBridgeError, HOST_TIMEOUT_MESSAGE } from '../bridgeClient';
import { plainError, toBoardError } from './errors';

const isPositiveInteger = (value: unknown): boolean => typeof value === 'number' && Number.isInteger(value) && value > 0;
import type { PersephoneFragment } from './types';

export const createActionsApi: PersephoneFragment = ({ client, log }) => {
  const request = async (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
    try {
      return ((await client.request(method, params)) ?? {}) as Record<string, unknown>;
    } catch (failure: unknown) {
      throw toBoardError(failure);
    }
  };
  return {
    api: {
      /** Synchronous and fire-and-forget: never throws, never returns a promise. The host drops malformed calls. */
      notify(message: string, type?: 'info' | 'success' | 'warning' | 'error', options?: { persistent?: boolean }): void {
        try {
          if (type === 'error') {
            log.error('[board]', message);
          }
          client.fire(PERSEPHONE_METHODS.notify, { message, type, persistent: options?.persistent === true });
        } catch {
          // fire-and-forget: a message that cannot be posted is dropped like one the host would drop
        }
      },
      /** Rejects like Persephone; the rejection is also swallowed here so an ignored call never becomes an unhandled one. */
      openRawLink(href: string, options?: unknown): Promise<void> {
        const result = request(PERSEPHONE_METHODS.openRawLink, { href, options }).then(() => undefined);
        void result.catch(() => undefined);
        return result;
      },
      /**
       * Persephone's `call(path, options?)`: the four page-side checks (its texts, its order) run before anything is sent; the host
       * validates again. The answer is the value itself. The page's own deadline is Persephone's dead-port guard; the host's is `timeoutMs`.
       */
      call(path: string, options?: { args?: unknown[]; value?: unknown; maxLength?: number; timeoutMs?: number }): Promise<unknown> {
        if (typeof path !== 'string' || path === '') {
          return Promise.reject(plainError('persephone.call() needs a non-empty path.'));
        }
        if (options?.args !== undefined && !Array.isArray(options.args)) {
          return Promise.reject(plainError('persephone.call() options.args must be an array.'));
        }
        if (options?.timeoutMs !== undefined && !isPositiveInteger(options.timeoutMs)) {
          return Promise.reject(plainError('persephone.call() options.timeoutMs must be a positive integer.'));
        }
        const params = {
          request: {
            path,
            ...(options?.args !== undefined ? { args: options.args } : {}),
            ...(options && Object.prototype.hasOwnProperty.call(options, 'value') ? { value: options.value } : {}),
            ...(options?.maxLength !== undefined ? { maxLength: options.maxLength } : {}),
            ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
          },
        };
        return client.request(PERSEPHONE_METHODS.call, params, { timeoutMs: PERSEPHONE_CALL_GUARD_MS }).then(
          (result) => result,
          (failure: unknown) => {
            if (failure instanceof BoardBridgeError && failure.code === 'internal' && failure.message === HOST_TIMEOUT_MESSAGE) {
              throw plainError('persephone.call() timed out.');
            }
            throw toBoardError(failure);
          },
        );
      },
      openContent(options: { editor: string; language?: string; title?: string; content?: string }): Promise<string> {
        if (!options || typeof options !== 'object') {
          return Promise.reject(plainError('openContent() expects an options object, e.g. { editor: "md-view" }.'));
        }
        return request(PERSEPHONE_METHODS.openContent, {
          options: { editor: options.editor, language: options.language, title: options.title, content: options.content },
        }).then((result) => {
          if (typeof result.pageId === 'string') {
            return result.pageId;
          }
          throw plainError('Malformed persephone.openContent() response.');
        });
      },
    },
  };
};
