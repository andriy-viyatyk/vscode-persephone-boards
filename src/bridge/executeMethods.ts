// `execute.*` bridge methods over a port. No `vscode` import: the port hides the processes.
import { parseRunRequest, type RunRequest } from '../execute/executeRequest';
import type { BridgeMethod } from './bridgeMethods';
import { BridgeFailure, type BoardExecuteInfo } from './protocol';

export interface BoardExecutePort {
  info(): BoardExecuteInfo | Promise<BoardExecuteInfo>;
  /** Answers when the process exists, or `{ pid: null }` when cancelled before it could start; rejects otherwise. */
  run(request: RunRequest): Promise<{ pid: number | null }>;
  cancel(id: string): boolean;
}

function idParam(params: unknown): string {
  if (!params || typeof params !== 'object' || Array.isArray(params) || typeof (params as { id?: unknown }).id !== 'string') {
    throw new BridgeFailure('invalid-params', 'id must be a string');
  }
  return (params as { id: string }).id;
}

export function createExecuteMethods(port: BoardExecutePort, options: { platform?: NodeJS.Platform } = {}): BridgeMethod[] {
  const platform = options.platform ?? process.platform;
  return [
    { name: 'execute.info', requires: 'execute', handler: () => port.info() },
    {
      name: 'execute.run',
      requires: 'execute',
      handler: (context) => port.run(parseRunRequest(context.params, { platform })),
    },
    {
      // No `requires`: cancelling cleans up the board's own runs, and must keep working after a revoke.
      name: 'execute.cancel',
      handler: (context) => ({ cancelled: port.cancel(idParam(context.params)) }),
    },
  ];
}
