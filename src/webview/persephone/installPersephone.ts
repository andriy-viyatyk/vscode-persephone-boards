// Assigns `window.persephone` at the top of the board's `<head>`, before any board script. It reads the boot block,
// builds the dependencies and composes the API. It must never stop the rest of the bootstrap: any failure (a duplicate
// fragment key included) is logged with `console.error` and `window.persephone` is left undefined.
import { createElements, highlightElement } from 'ai-vision/dom';
import { AI_VISION_SCHEMA_VERSION, expose } from 'ai-vision/remote';
import { PERSEPHONE_BOOT_ID, fallbackPersephoneBoot, parsePersephoneBoot, type PersephoneBoot } from '../../bridge/persephoneBoot';
import type { ThemeKind } from '../../bridge/protocol';
import type { BridgeClient } from '../bridgeClient';
import { themeKindFromClasses } from '../themeKind';
import { createDomChromePort } from './chrome/chromeHost';
import { createPersephoneApi } from './composePersephone';
import { createHandshake } from './handshake';
import { installLinkRouting } from './linkClickDom';
import type { WebviewPageState } from './pageStateStore';
import { createDomThemeResolver } from './themeDom';
import type { AppChannel } from './types';

export const PERSEPHONE_GLOBAL = 'persephone';

function readBoot(): PersephoneBoot {
  const text = document.getElementById(PERSEPHONE_BOOT_ID)?.textContent;
  const parsed = parsePersephoneBoot(text);
  if (parsed) {
    return parsed;
  }
  // An absent block is a host built without the hook (the board still works with defaults); a present but unreadable one is a bug.
  if (text) {
    console.warn('persephone: the boot block is invalid; using defaults (no message tables)');
  }
  const kind: ThemeKind = themeKindFromClasses(document.body?.className ?? '') ?? 'dark';
  return fallbackPersephoneBoot(kind);
}

export function installPersephone(client: BridgeClient, state: WebviewPageState, appChannel: AppChannel): void {
  try {
    const boot = readBoot();
    for (const warning of boot.warnings) {
      console.warn(warning);
    }
    const api = createPersephoneApi({
      client,
      boot,
      state,
      theme: createDomThemeResolver({ bootKind: boot.themeKind }),
      // Sent now, right after `hello` (the caller announced the page first), so the host sees page start before the handshake.
      whenHandshake: createHandshake(client, console).whenHandshake,
      fetchDom: {
        createResponse: (head, body) => new Response(body, head),
        createAbortError: () => new DOMException('The fetch was aborted.', 'AbortError'),
        isBlob: (value) => value instanceof Blob,
        readBlob: (blob) => (blob as Blob).arrayBuffer(),
      },
      log: console,
      // Lazy: no DOM is touched until a board calls toolbar / statusBar / setStatusText with something to show.
      chrome: createDomChromePort({ warn: (message) => console.warn(message), error: (...args) => console.error(...args) }),
      // The real ESM library (bundled by esbuild); `ai-vision-api.ts` only sees the structural `AiVisionPageLib`.
      aiVision: { lib: { AI_VISION_SCHEMA_VERSION, expose, createElements, highlightElement }, channel: appChannel },
    });
    (window as unknown as Record<string, unknown>)[PERSEPHONE_GLOBAL] = api;
    installLinkRouting((href) => (api as { openRawLink(href: string): Promise<void> }).openRawLink(href));
  } catch (error: unknown) {
    console.error('persephone: the board API could not be installed', error);
  }
}
