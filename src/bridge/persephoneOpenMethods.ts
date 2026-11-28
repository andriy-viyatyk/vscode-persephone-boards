// Host half of `persephone.openRawLink` and `persephone.openContent` (US-041; contract 2.3). Over ports, no `vscode`
// import. No `requires`: the handlers throw Persephone's own messages. External targets need the live `openExternal`
// grant; without it an http(s) link opens in an in-editor browser (Persephone falls back to its Browser tab).
import { coded } from '../files/fileErrors';
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import { parseOpenContent, type OpenContentRequest } from '../opening/openContentRequest';
import { parseOpenRawLink, type RawLinkOptions } from '../opening/rawLink';
import type { BridgeMethod } from './bridgeMethods';
import { PERSEPHONE_METHODS } from './protocol';

export interface LinkOpenerPort {
  openPath(path: string, options: RawLinkOptions): Promise<void>;
  openPng(base64: string): Promise<void>;
  /** `vscode.env.openExternal`. */
  openExternal(url: string): Promise<void>;
  /** Simple Browser: the http(s) fallback of a board without `openExternal`. */
  openInBrowser(url: string): Promise<void>;
}

export interface ContentOpenerPort {
  /** Creates the document and resolves its id (the document uri string). */
  open(request: OpenContentRequest): Promise<string>;
}

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});

export function createPersephoneOpenMethods(ports: { link: LinkOpenerPort; content: ContentOpenerPort }): BridgeMethod[] {
  return [
    {
      name: PERSEPHONE_METHODS.openRawLink,
      handler: async ({ params, grant }) => {
        const { href, options } = asRecord(params);
        const { target, options: parsed } = parseOpenRawLink(href, options);
        switch (target.kind) {
          case 'path':
            await ports.link.openPath(target.path, parsed);
            break;
          case 'png':
            await ports.link.openPng(target.base64);
            break;
          case 'external':
            if (grant.effective.openExternal) {
              await ports.link.openExternal(target.url);
            } else if (target.scheme === 'mailto') {
              throw coded('permission-denied', permissionDeniedMessage('openExternal'));
            } else {
              await ports.link.openInBrowser(target.url);
            }
            break;
        }
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.openContent,
      handler: async ({ params }) => ({ pageId: await ports.content.open(parseOpenContent(asRecord(params).options)) }),
    },
  ];
}
