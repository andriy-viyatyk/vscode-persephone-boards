// `persephone.busy` (US-065): the host half of `setBoardBusy`. Fire-and-forget; the webview is untrusted, so only a real
// boolean counts. Ignored for a content host (Persephone ignores `setBoardBusy` there too). No `requires`: the flag only keeps
// this board's own processes alive across a reload, and they still die with the panel. No `vscode` import.
import type { BridgeMethod } from './bridgeMethods';
import { PERSEPHONE_METHODS } from './protocol';

export interface BoardBusyPort {
  set(busy: boolean): void;
  contentHost: boolean;
  log?: { warn(message: string): void };
}

export function createPersephoneBusyMethods(port: BoardBusyPort): BridgeMethod[] {
  let warned = false;
  return [
    {
      name: PERSEPHONE_METHODS.setBusy,
      handler: ({ params }) => {
        const busy = params && typeof params === 'object' ? (params as { busy?: unknown }).busy : undefined;
        if (busy !== true && busy !== false) {
          return {};
        }
        if (port.contentHost) {
          if (!warned) {
            warned = true;
            port.log?.warn('persephone.setBoardBusy is ignored for a content-host board');
          }
          return {};
        }
        port.set(busy);
        return {};
      },
    },
  ];
}
