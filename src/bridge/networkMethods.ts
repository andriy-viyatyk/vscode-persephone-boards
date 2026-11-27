// `network.*` bridge methods over a port. No `vscode` import: the port hides the sockets.
import { parseFetchRequest, type FetchRequest } from '../network/fetchRequest';
import type { NetworkMode } from '../network/fetchErrors';
import type { BridgeMethod, MethodContext } from './bridgeMethods';
import { BridgeFailure, type BoardNetworkHostResponse, type BoardNetworkInfo } from './protocol';

export interface BoardNetworkPort {
  info(mode: NetworkMode): BoardNetworkInfo;
  fetch(request: FetchRequest, mode: NetworkMode): Promise<BoardNetworkHostResponse>;
  cancel(id: string): boolean;
}

function idParam(params: unknown): string {
  if (!params || typeof params !== 'object' || Array.isArray(params) || typeof (params as { id?: unknown }).id !== 'string') {
    throw new BridgeFailure('invalid-params', 'id must be a string');
  }
  return (params as { id: string }).id;
}

function modeOf(context: MethodContext): NetworkMode {
  const mode = context.grant.effective.network;
  if (mode === false) {
    throw new BridgeFailure('permission-denied', 'network access is not granted');
  }
  return mode;
}

export function createNetworkMethods(port: BoardNetworkPort): BridgeMethod[] {
  return [
    { name: 'network.info', requires: 'network', handler: (context) => port.info(modeOf(context)) },
    {
      name: 'network.fetch',
      requires: 'network',
      handler: (context) => {
        const mode = modeOf(context);
        return port.fetch(parseFetchRequest(context.params, mode), mode);
      },
    },
    {
      // No `requires`: cancelling cleans up the board's own requests, and must keep working after a revoke.
      name: 'network.cancel',
      handler: (context) => ({ cancelled: port.cancel(idParam(context.params)) }),
    },
  ];
}
