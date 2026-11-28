// `persephone.fetch` bridge methods over a port (US-042). No `requires`: the denial is raised here with Persephone's text and
// without `boardCode`, so the page shows a plain `Error`. Binary bodies cross as base64 (page -> host) and as a typed array or
// base64 (host -> page, `HOST_BYTES_AS_BASE64`). No `vscode` import.
import type { NetworkMode } from '../network/fetchErrors';
import type { FetchRequest } from '../network/fetchRequest';
import { parsePersephoneFetchRequest } from '../network/persephoneFetchRequest';
import { toPersephoneFetchFailure } from '../network/persephoneFetchErrors';
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, HOST_BYTES_AS_BASE64, PERSEPHONE_METHODS, type PersephoneFetchAnswer } from './protocol';

export interface BoardFetchPort {
  fetchBinary(request: FetchRequest, mode: NetworkMode): Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }>;
  cancel(id: string): boolean;
}

/** Statuses a `Response` cannot carry a body for. */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

export function createPersephoneFetchMethods(port: BoardFetchPort, options: { bytesAsBase64?: boolean } = {}): BridgeMethod[] {
  const asBase64 = options.bytesAsBase64 ?? HOST_BYTES_AS_BASE64;
  return [
    {
      name: PERSEPHONE_METHODS.fetch,
      handler: async (context): Promise<PersephoneFetchAnswer> => {
        const mode = context.grant.effective.network;
        if (mode === false) {
          throw new BridgeFailure('permission-denied', permissionDeniedMessage('network'));
        }
        const request = parsePersephoneFetchRequest(context.params, mode);
        try {
          const response = await port.fetchBinary(request, mode);
          let body: string | Uint8Array | null = null;
          if (!NULL_BODY_STATUSES.has(response.status)) {
            body = asBase64
              ? response.body.toString('base64')
              : new Uint8Array(response.body.buffer.slice(response.body.byteOffset, response.body.byteOffset + response.body.byteLength));
          }
          return { status: response.status, statusText: response.statusText, headers: response.headers, body };
        } catch (error) {
          throw toPersephoneFetchFailure(error, { url: request.url.href, timeoutMs: request.timeoutMs });
        }
      },
    },
    {
      // No gate: cancelling cleans up the board's own request, and must keep working after a revoke.
      name: PERSEPHONE_METHODS.fetchAbort,
      handler: ({ params }) => {
        const id = params && typeof params === 'object' ? (params as { id?: unknown }).id : undefined;
        if (typeof id === 'string') {
          port.cancel(id);
        }
        return {};
      },
    },
  ];
}
