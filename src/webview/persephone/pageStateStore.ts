// `persephone.pageState` over the webview's own state (measurement decision D4): the one store whose lifetime is exactly
// "this page" (a new webview starts empty, VS Code discards a closed page's state, tab panels, custom editors and views
// restore it after a window reload). The webview state is one object shared with `boardKey`/`boardId`, so every write
// here merges into the whole root and this is the only code that calls `setState` (the bootstrap goes through `mergeRoot`).
// DOM-free: takes the `getState`/`setState` pair.
import type { PageStatePort } from './types';

export interface WebviewStateApi {
  getState(): unknown;
  setState(state: unknown): void;
}

export const PAGE_STATE_FIELD = 'pageState';

export interface WebviewPageState extends PageStatePort {
  /** Merges plain fields (`boardKey`, `boardId`) into the root, keeping everything else, `pageState` included. */
  mergeRoot(partial: Record<string, unknown>): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function createWebviewPageState(api: WebviewStateApi): WebviewPageState {
  const readRoot = (): Record<string, unknown> => {
    const root = api.getState();
    return isRecord(root) ? root : {};
  };
  const readEntries = (root: Record<string, unknown>): Record<string, unknown> => {
    const entries = root[PAGE_STATE_FIELD];
    return isRecord(entries) ? entries : {};
  };
  const owns = (entries: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(entries, key);
  return {
    read(key) {
      const entries = readEntries(readRoot());
      return owns(entries, key) ? entries[key] : undefined;
    },
    write(key, value) {
      const root = readRoot();
      api.setState({ ...root, [PAGE_STATE_FIELD]: { ...readEntries(root), [key]: value } });
    },
    remove(key) {
      const root = readRoot();
      const entries = readEntries(root);
      if (!owns(entries, key)) {
        return;
      }
      const next = { ...entries };
      delete next[key];
      api.setState({ ...root, [PAGE_STATE_FIELD]: next });
    },
    mergeRoot(partial) {
      api.setState({ ...readRoot(), ...partial });
    },
  };
}
