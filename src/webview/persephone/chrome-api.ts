// `persephone.toolbar`, `persephone.statusBar` and `persephone.setStatusText` (US-059), the port of the page end of Persephone's
// `board-shim/chrome-api.ts:47-64` joined to the host end that Persephone keeps outside the page: the validation
// (`boardChromeProtocol.ts`), the catalog (`chromeState.ts`) and, through the `ChromePort`, the bars. The page-side coercions
// (a non-array becomes `[]`, a non-string text becomes `String(text ?? "")`) are Persephone's. `persephone.view` stays in `core-api.ts`.
// DOM-free: the DOM sits behind `deps.chrome`.
import {
  normalizeBoardStatusBarPatches,
  normalizeBoardStatusBarSet,
  normalizeToolbarControlPatches,
  normalizeToolbarControlSet,
} from './chrome/boardChromeProtocol';
import { ChromeState } from './chrome/chromeState';
import type { BoardToolbarControlType } from './chrome/uiCatalog';
import { Listeners } from './primitives';
import type { PersephoneFragment } from './types';

interface ToolbarActionEvent {
  readonly id: string;
  readonly type: BoardToolbarControlType;
  readonly value?: boolean | string;
}

const CONTROL_TYPES: ReadonlySet<unknown> = new Set(['button', 'toggle', 'menu', 'select', 'segmented', 'input', 'breadcrumb']);
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const createChromeApi: PersephoneFragment = ({ chrome, log }) => {
  const warn = (message: string): void => log.warn(message);
  const state = new ChromeState(warn);
  const toolbarActionListeners = new Listeners<[ToolbarActionEvent]>('persephone.toolbar.onAction callback error:', {
    log: (...args) => log.error(...args),
  });
  const statusBarActionListeners = new Listeners<[{ id: string }]>('persephone.statusBar.onAction callback error:', {
    log: (...args) => log.error(...args),
  });
  state.subscribe((snapshot) => chrome.render(snapshot));
  chrome.setActions({
    // Persephone's `toolbar.control` filter (`board-shim/chrome-api.ts:26-33`): a malformed action never reaches a board.
    toolbar: (data) => {
      if (typeof data.id !== 'string' || !data.id || !CONTROL_TYPES.has(data.type)
        || (data.value !== undefined && typeof data.value !== 'boolean' && typeof data.value !== 'string')) {
        return;
      }
      const type = data.type as BoardToolbarControlType;
      const value = type === 'button' ? undefined : data.value;
      if (value !== undefined) {
        // Host-owned value: stored in the catalog before the board hears, so a later re-render (any `update`,
        // `setText` or status-bar call) shows what the user picked, as Persephone's host keeps it.
        state.recordUserValue(data.id, type, value);
      }
      toolbarActionListeners.emit({ id: data.id, type, ...(value !== undefined ? { value } : {}) });
    },
    // `statusBar.action` (`:34-37`).
    statusBar: (data) => {
      if (typeof data.id !== 'string' || !SAFE_ID.test(data.id)) {
        return;
      }
      statusBarActionListeners.emit({ id: data.id });
    },
  });
  return {
    api: {
      toolbar: {
        set(controls: unknown): void {
          state.setToolbar(normalizeToolbarControlSet(Array.isArray(controls) ? controls : [], warn));
        },
        update(partial: unknown): void {
          state.updateToolbar(normalizeToolbarControlPatches(Array.isArray(partial) ? partial : [], warn));
        },
        setText(text: unknown): void {
          state.setToolbarText(typeof text === 'string' ? text : String(text ?? ''));
        },
        onAction: (callback: (event: ToolbarActionEvent) => void) => toolbarActionListeners.add(callback),
      },
      statusBar: {
        set(items: unknown): void {
          state.setStatusBar(normalizeBoardStatusBarSet(Array.isArray(items) ? items : [], warn));
        },
        update(id: string, patch: Record<string, unknown>): void {
          state.updateStatusBar(normalizeBoardStatusBarPatches([{ id, ...patch }], warn));
        },
        onAction: (callback: (event: { id: string }) => void) => statusBarActionListeners.add(callback),
      },
      setStatusText(text: unknown): void {
        try {
          state.setStatusText(typeof text === 'string' ? text : String(text ?? ''));
        } catch {
          // Persephone: "parent gone"; here a failing render must not break the board
        }
      },
    },
  };
};
