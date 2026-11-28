// The file members of `window.persephone` (contract 2.3), a port of Persephone's `board-shim/files-api.ts`: thin wire calls
// plus the page-side logic of `watch`. Bytes travel as base64 (`bytes.ts`). Long calls (dialogs, the remember modal,
// file transfers) wait without the default answer timeout. DOM-free.
import { NO_TIMEOUT_MS, PERSEPHONE_METHODS, PERSEPHONE_WATCH_EVENT, type PathWatchBatch } from '../../bridge/protocol';
import { base64ToBytes, bytesToBase64, toBytes } from './bytes';
import { codedError, plainError, toBoardError } from './errors';
import type { PersephoneFragment } from './types';

/** `listFolder` walks a tree on the host: more than the default 30 seconds. */
export const LIST_FOLDER_TIMEOUT_MS = 120_000;

type Encoding = 'utf8' | 'base64' | 'binary';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const createFilesApi: PersephoneFragment = ({ client, log }) => {
  const call = async (method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>> => {
    try {
      return ((await client.request(method, params, timeoutMs === undefined ? undefined : { timeoutMs })) ?? {}) as Record<string, unknown>;
    } catch (failure: unknown) {
      throw toBoardError(failure);
    }
  };
  const watchCallbacks = new Map<number, (batch: PathWatchBatch) => void>();
  let watchIdCounter = 0;
  client.onEvent(PERSEPHONE_WATCH_EVENT, (data) => {
    const payload = (data ?? {}) as { watchId?: unknown; batch?: PathWatchBatch };
    const callback = typeof payload.watchId === 'number' ? watchCallbacks.get(payload.watchId) : undefined;
    if (!callback || !payload.batch) {
      return;
    }
    try {
      callback(payload.batch);
    } catch (error: unknown) {
      log.error('persephone.watch callback error:', messageOf(error));
    }
    if (payload.batch.ended) {
      watchCallbacks.delete(payload.watchId as number);
    }
  });
  return {
    api: {
      openFileDialog: async (params?: unknown): Promise<string[] | undefined> => {
        const { paths } = await call(PERSEPHONE_METHODS.openFileDialog, { params: params ?? {} }, NO_TIMEOUT_MS);
        return Array.isArray(paths) ? (paths as string[]) : undefined;
      },
      saveFileDialog: async (params?: unknown): Promise<string | undefined> => {
        const { path } = await call(PERSEPHONE_METHODS.saveFileDialog, { params: params ?? {} }, NO_TIMEOUT_MS);
        return typeof path === 'string' ? path : undefined;
      },
      openFolderDialog: async (params?: unknown): Promise<string[] | undefined> => {
        const { paths } = await call(PERSEPHONE_METHODS.openFolderDialog, { params: params ?? {} }, NO_TIMEOUT_MS);
        return Array.isArray(paths) ? (paths as string[]) : undefined;
      },
      listFolder: (path: string, options?: unknown): Promise<unknown> =>
        call(PERSEPHONE_METHODS.listFolder, { path, options: options ?? {} }, LIST_FOLDER_TIMEOUT_MS),
      watch: (path: string, callback: (batch: PathWatchBatch) => void, options?: { recursive?: boolean; debounceMs?: number }): Promise<() => void> => {
        if (typeof callback !== 'function') {
          return Promise.reject(codedError('invalid-argument', 'persephone.watch() needs a callback function.'));
        }
        if (watchIdCounter >= Number.MAX_SAFE_INTEGER) {
          return Promise.reject(plainError('persephone.watch() exhausted its local watch ids.'));
        }
        const watchId = ++watchIdCounter;
        watchCallbacks.set(watchId, callback);
        return call(PERSEPHONE_METHODS.watch, { watchId, path, options }).then(
          () => {
            let disposed = false;
            return () => {
              if (disposed) {
                return;
              }
              disposed = true;
              watchCallbacks.delete(watchId);
              void call(PERSEPHONE_METHODS.unwatch, { watchId }).catch((error: unknown) => {
                log.warn('persephone.watch disposer failed:', messageOf(error));
              });
            };
          },
          (error: unknown) => {
            watchCallbacks.delete(watchId);
            throw error;
          },
        );
      },
      rememberFolder: async (path: string): Promise<boolean> =>
        (await call(PERSEPHONE_METHODS.rememberFolder, { path }, NO_TIMEOUT_MS)).remembered === true,
      rememberFile: async (path: string): Promise<boolean> =>
        (await call(PERSEPHONE_METHODS.rememberFile, { path }, NO_TIMEOUT_MS)).remembered === true,
      getFileAccess: async (path: string): Promise<{ read: boolean; write: boolean }> => {
        const result = await call(PERSEPHONE_METHODS.getFileAccess, { path });
        return { read: result.read === true, write: result.write === true };
      },
      readFile: async (path: string, options?: { encoding?: Encoding }): Promise<string | Uint8Array> => {
        const encoding = options?.encoding;
        const result = await call(PERSEPHONE_METHODS.readFile, { path, encoding }, NO_TIMEOUT_MS);
        if (encoding === 'binary') {
          return base64ToBytes(typeof result.base64 === 'string' ? result.base64 : '');
        }
        return typeof result.text === 'string' ? result.text : typeof result.base64 === 'string' ? result.base64 : '';
      },
      writeFile: async (path: string, data: string | Uint8Array | ArrayBuffer, options?: { encoding?: Encoding }): Promise<void> => {
        const encoding = options?.encoding;
        const params: Record<string, unknown> = { path, encoding };
        if (encoding === 'binary') {
          const bytes = toBytes(data);
          if (bytes) {
            params.data = bytesToBase64(bytes);
          } else {
            params.binaryInvalid = true;
          }
        } else if (data === undefined || data === null || typeof data === 'string') {
          params.data = data;
        } else {
          params.dataInvalid = true;
        }
        await call(PERSEPHONE_METHODS.writeFile, params, NO_TIMEOUT_MS);
      },
      trashFile: async (path: string): Promise<void> => {
        await call(PERSEPHONE_METHODS.trashFile, { path });
      },
    },
  };
};
