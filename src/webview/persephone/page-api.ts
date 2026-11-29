// `persephone.page` (contract 2.2): only `visible` and `onVisibilityChange`. `setModified`, `onSaveRequest`,
// `onDiscardRequest` and the mute / voice members are absent (decision 9.5). `setBoardBusy` / `getBoardBusy` (US-065) live here too. A port of the visibility half of
// Persephone's `board-shim/page-api.ts:69-70,88-92,116-118,124-134`: starts `false`, set by the handshake and by
// `persephone.page.visibility` events, emits only on change, the listeners replay the current value inside `add`.
// The value is "the board's tab or view is on screen", driven by the host. DOM-free.
import { PERSEPHONE_METHODS, PERSEPHONE_VISIBILITY_EVENT } from '../../bridge/protocol';
import { HOST_UNAVAILABLE_MESSAGE, plainError } from './errors';
import { Listeners } from './primitives';
import type { PersephoneFragment } from './types';

export const createPageApi: PersephoneFragment = ({ client, whenHandshake, log }) => {
  let pageVisible = false;
  // Persephone's shim: `null` until a page set it or the handshake delivered the host's value (US-065).
  let boardBusy: boolean | null = null;
  const listeners = new Listeners<[boolean]>('persephone.page.onVisibilityChange callback error:', {
    replay: () => [pageVisible],
    log: (...args) => log.error(...args),
  });
  const setPageVisibility = (visible: boolean): void => {
    if (pageVisible === visible) {
      return;
    }
    pageVisible = visible;
    listeners.emit(visible);
  };
  client.onEvent(PERSEPHONE_VISIBILITY_EVENT, (data) => {
    const visible = (data as { visible?: unknown } | undefined)?.visible;
    if (typeof visible === 'boolean') {
      setPageVisibility(visible);
    }
  });
  void whenHandshake().then(
    (info) => {
      setPageVisibility(info.visible);
      boardBusy ??= info.busy;
    },
    () => undefined,
  );
  return {
    api: {
      setBoardBusy(busy: boolean): void {
        boardBusy = !!busy;
        client.fire(PERSEPHONE_METHODS.setBusy, { busy: boardBusy });
      },
      async getBoardBusy(): Promise<boolean> {
        if (boardBusy !== null) {
          return boardBusy;
        }
        try {
          await whenHandshake();
        } catch {
          throw plainError(HOST_UNAVAILABLE_MESSAGE);
        }
        return boardBusy ?? false;
      },
      page: {
        get visible(): boolean {
          return pageVisible;
        },
        onVisibilityChange(callback: (visible: boolean) => void): () => void {
          if (typeof callback !== 'function') {
            throw new TypeError('persephone.page.onVisibilityChange expects a function.');
          }
          return listeners.add(callback);
        },
      },
    },
  };
};
