// `persephone.page` (contract 2.2): only `visible` and `onVisibilityChange`. `setModified`, `onSaveRequest`,
// `onDiscardRequest` and the mute / busy / voice members are absent (decision 9.5). A port of the visibility half of
// Persephone's `board-shim/page-api.ts:69-70,88-92,116-118,124-134`: starts `false`, set by the handshake and by
// `persephone.page.visibility` events, emits only on change, the listeners replay the current value inside `add`.
// The value is "the board's tab or view is on screen", driven by the host. DOM-free.
import { PERSEPHONE_VISIBILITY_EVENT } from '../../bridge/protocol';
import { Listeners } from './primitives';
import type { PersephoneFragment } from './types';

export const createPageApi: PersephoneFragment = ({ client, whenHandshake, log }) => {
  let pageVisible = false;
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
    (info) => setPageVisibility(info.visible),
    () => undefined,
  );
  return {
    api: {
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
