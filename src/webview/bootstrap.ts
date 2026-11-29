// Runs as a classic synchronous script at the top of the board's <head>, before any board script.
import { vscodeApi } from './vscodeApi';
import { BridgeClient } from './bridgeClient';
import { createAppChannel } from './appChannel';
import { installDebugPage, type InstalledDebugPage } from './debugPage';
import { bootstrapUrl } from './bootstrapUrl';
import { createPageCommands } from './pageCommands';
import { createPageDomEnv } from './pageDomEnv';
import { installPersephone } from './persephone/installPersephone';
import { createDomPageState } from './persephone/pageStateDom';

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

/**
 * Tells the host a new page loaded (`hello`: it kills the old page's processes and watchers). The answer is empty and
 * ignored; the signal is the call itself.
 */
function announcePage(client: BridgeClient): void {
  client.request('hello', {}).then(
    () => undefined,
    (error: unknown) => console.warn('persephone: hello failed', error),
  );
}

/** Console / error capture for `board-debug`; must run before anything else so nothing the page does is missed. */
function installDebug(): InstalledDebugPage | undefined {
  try {
    // Page commands (US-028) share the debug channel; a failure here must not stop capture either.
    let commands: ReturnType<typeof createPageCommands> | undefined;
    try {
      commands = createPageCommands(createPageDomEnv(), { bootstrapUrl });
    } catch {
      commands = undefined;
    }
    return installDebugPage(
      {
        target: window,
        console,
        post: (message) => vscodeApi.postMessage(message),
        timers: {
          setTimeout: (callback, ms) => window.setTimeout(callback, ms),
          clearTimeout: (handle) => window.clearTimeout(handle as number),
        },
        now: () => Date.now(),
        random: () => Math.random(),
        describePage: () => ({ readyState: document.readyState, visibility: document.visibilityState }),
      },
      commands ? { commands: commands.handlers, ignoreError: commands.ignoreError } : {},
    );
  } catch {
    // Capture is best effort: it must never stop the bridge from installing.
    return undefined;
  }
}

function main(): void {
  // 0. Debug capture (US-027).
  const debugPage = installDebug();
  // 1. Tell the host which board this document is (restored after a window reload). Merged, never replaced:
  //    the webview state also holds the page's `persephone.pageState`.
  const pageState = createDomPageState();
  pageState.mergeRoot({ boardKey: readMeta('board-key'), boardId: readMeta('board-id') });
  // 2. In-page anchors.
  installAnchorFix();
  // 3. One bridge client; the page-start signal, then `window.persephone`.
  const client = new BridgeClient(vscodeApi);
  window.addEventListener('message', (event) => client.handleMessage(event.data));
  announcePage(client);
  installPersephone(client, pageState, createAppChannel(debugPage));
}

main();
