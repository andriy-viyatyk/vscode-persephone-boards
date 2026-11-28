// `persephone.notify`, `openRawLink` and `openContent` (contract 2.1 and 2.3), ports of the matching members of Persephone's
// `board-shim/bridge-actions-api.ts`. DOM-free.
import { PERSEPHONE_METHODS } from '../../bridge/protocol';
import { plainError, toBoardError } from './errors';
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
