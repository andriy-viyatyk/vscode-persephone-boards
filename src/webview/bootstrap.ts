// Runs as a classic synchronous script at the top of the board's <head>, before any board script.
import { vscodeApi } from './vscodeApi';
import { BOARD_API_GLOBAL, FALLBACK_BOOT, createBoardApi, parseBootContext } from './boardApi';
import { BridgeClient } from './bridgeClient';
import { themeKindFromClasses } from './themeKind';
import { createBodyThemeSource } from './themeWatcher';

function readMeta(name: string): string {
  return document.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? '';
}

/** `<base href>` turns `href="#x"` into base+hash; keep in-page anchors working. */
function installAnchorFix(): void {
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      if (!target) {
        return;
      }
      event.preventDefault();
      const id = decodeURIComponent((target.getAttribute('href') ?? '').slice(1));
      if (id) {
        document.getElementById(id)?.scrollIntoView();
      } else {
        window.scrollTo(0, 0);
      }
    },
    true,
  );
}

function installBridge(): void {
  const parsed = parseBootContext(readMeta('board-boot'));
  if (!parsed) {
    console.warn('boardApi: boot context missing or invalid; no features available');
  }
  const boot = parsed ?? { ...FALLBACK_BOOT, themeKind: themeKindFromClasses(document.body?.className ?? '') ?? 'dark' };
  const client = new BridgeClient(vscodeApi);
  window.addEventListener('message', (event) => client.handleMessage(event.data));
  const api = createBoardApi({ boot, client, theme: createBodyThemeSource() });
  Object.defineProperty(window, BOARD_API_GLOBAL, { value: api, writable: false, configurable: false, enumerable: true });
  // Pull handshake in the background (also what makes the bridge usable after a panel restore).
  client.request('hello', { clientVersion: boot.version }).then(
    (result) => {
      const features = (result as { features?: unknown }).features;
      if (JSON.stringify(features) !== JSON.stringify(boot.features)) {
        console.warn('boardApi: host feature list differs from the boot context', features, boot.features);
      }
    },
    (error: unknown) => console.warn('boardApi: hello failed', error),
  );
}

function main(): void {
  // 1. Tell the host which board this document is (restored after a window reload).
  vscodeApi.setState({ boardKey: readMeta('board-key'), boardId: readMeta('board-id') });
  // 2. In-page anchors.
  installAnchorFix();
  // 3. Bridge and `window.boardApi` (US-006).
  installBridge();
}

main();
