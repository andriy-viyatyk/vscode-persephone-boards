// `persephone.notify` and `persephone.clipboard.writeText` over ports (Persephone `rpc/events.ts:117-123`,
// `rpc/app.ts:177-180`). No `vscode` import, no permission. `notify` never fails: a call the host would drop is
// answered with `{}` like any other (the page ignores the answer).
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, PERSEPHONE_METHODS } from './protocol';

export const NOTIFY_TYPES = ['info', 'success', 'warning', 'error'] as const;
export type NotifyType = (typeof NOTIFY_TYPES)[number];

export interface BoardNotifyPort {
  notify(message: string, type: NotifyType): void;
}

export interface ClipboardPort {
  writeText(text: string): Thenable<void>;
}

function paramsObject(params: unknown): Record<string, unknown> {
  return params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
}

export function createAppMethods(ports: { notifier: BoardNotifyPort; clipboard: ClipboardPort }): BridgeMethod[] {
  return [
    {
      name: PERSEPHONE_METHODS.notify,
      handler: ({ params }) => {
        const { message, type, persistent } = paramsObject(params);
        // The host's drop rules: no message, a type outside the four, a persistent flag that is not a boolean.
        if (typeof message !== 'string' || message === '') {
          return {};
        }
        if (type !== undefined && !(NOTIFY_TYPES as readonly unknown[]).includes(type)) {
          return {};
        }
        if (persistent !== undefined && typeof persistent !== 'boolean') {
          return {};
        }
        // `persistent` is accepted and ignored: VS Code decides how long a notification stays.
        ports.notifier.notify(message, (type as NotifyType | undefined) ?? 'info');
        return {};
      },
    },
    {
      name: PERSEPHONE_METHODS.clipboardWriteText,
      handler: async ({ params }) => {
        const { text } = paramsObject(params);
        if (typeof text !== 'string') {
          throw new BridgeFailure('invalid-params', 'clipboard.writeText needs a string.');
        }
        await ports.clipboard.writeText(text);
        return {};
      },
    },
  ];
}
