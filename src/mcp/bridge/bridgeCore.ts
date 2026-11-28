// One job: the bridge's behaviour. Answers initialize, ping and tools/list locally; picks the window lazily at the first
// tools/call; relays that call to the window (one re-selection and retry only when nothing reached a live window).
// All effects are injected, so the logic is tested with no process, directory or socket.
import { errorToolResult } from '../callTool';
import {
  errorResponse,
  INVALID_REQUEST,
  isNotification,
  isRecord,
  isRequest,
  isResponse,
  METHOD_NOT_FOUND,
  resultResponse,
  type JsonRpcId,
} from '../jsonRpc';
import { initializeResult, LATEST_VERSION, negotiateVersion, toolsListResult } from '../mcpProtocol';
import type { Relay } from './httpRelay';
import { selectWindow, type LiveWindow, type Selection } from './windowSelection';

export const ROOTS_TIMEOUT_MS = 3000;

export interface BridgeDeps {
  readRegistry: () => LiveWindow[];
  relay: Relay;
  /** One JSON-RPC message to the client (one line on stdout). */
  send: (message: unknown) => void;
  /** stderr only. */
  log: (message: string) => void;
  cwd?: string;
  explicitWorkspace?: string;
  platform: NodeJS.Platform;
  realpath?: (value: string) => string;
  serverVersion: string;
  rootsTimeoutMs?: number;
}

export interface Bridge {
  handle(message: Record<string, unknown>): Promise<void>;
}

export function createBridge(deps: BridgeDeps): Bridge {
  let protocolVersion = LATEST_VERSION;
  let clientHasRoots = false;
  let rootsCache: string[] | undefined;
  let nextRootsId = 1;
  const pendingRoots = new Map<JsonRpcId, (roots: string[]) => void>();
  let current: LiveWindow | undefined;

  const askRoots = (): Promise<string[]> => {
    if (rootsCache) {
      return Promise.resolve(rootsCache);
    }
    const id = `persephone-vscode-roots-${nextRootsId++}`;
    return new Promise<string[]>((resolve) => {
      const timer = setTimeout(() => {
        pendingRoots.delete(id);
        deps.log('the client did not answer roots/list in time');
        resolve([]);
      }, deps.rootsTimeoutMs ?? ROOTS_TIMEOUT_MS);
      pendingRoots.set(id, (roots) => {
        clearTimeout(timer);
        pendingRoots.delete(id);
        rootsCache = roots;
        resolve(roots);
      });
      deps.send({ jsonrpc: '2.0', id, method: 'roots/list' });
    });
  };

  const choose = async (force: boolean): Promise<Selection> => {
    const windows = deps.readRegistry();
    if (!force && current) {
      const same = windows.find((window) => window.pid === current?.pid && window.port === current.port && window.token === current.token);
      if (same) {
        return { ok: true, window: same, reason: 'unchanged' };
      }
    }
    const selection = await selectWindow({
      windows,
      explicit: deps.explicitWorkspace,
      cwd: deps.cwd,
      getRootUris: clientHasRoots ? askRoots : undefined,
      platform: deps.platform,
      realpath: deps.realpath,
    });
    if (selection.ok) {
      current = selection.window;
      const folders = selection.window.workspaceFolders.join('; ') || 'no folder';
      deps.log(`using window pid ${selection.window.pid} (${folders}) ${selection.reason}`);
      if (selection.warning) {
        deps.log(`warning: ${selection.warning}`);
      }
    } else {
      current = undefined;
    }
    return selection;
  };

  const handleToolsCall = async (request: Record<string, unknown> & { id: string | number }): Promise<void> => {
    const fail = (text: string): void => deps.send(resultResponse(request.id, errorToolResult(text)));
    let selection = await choose(false);
    if (!selection.ok) {
      fail(selection.error);
      return;
    }
    let result = await deps.relay(selection.window, request, protocolVersion);
    if (result.kind === 'gone') {
      deps.log(`window pid ${selection.window.pid} is gone or changed (${result.message}); selecting again`);
      selection = await choose(true);
      if (!selection.ok) {
        fail(selection.error);
        return;
      }
      result = await deps.relay(selection.window, request, protocolVersion);
    }
    if (result.kind === 'ok') {
      if (result.body !== undefined) {
        deps.send(result.body);
      }
      return;
    }
    fail(`Could not reach the VS Code window (pid ${selection.window.pid}): ${result.message}. If the window was reloaded, call again.`);
  };

  return {
    async handle(message: Record<string, unknown>): Promise<void> {
      try {
        if (isResponse(message)) {
          const roots = isRecord(message.result) && Array.isArray(message.result.roots) ? message.result.roots : [];
          const uris = roots.flatMap((root) => (isRecord(root) && typeof root.uri === 'string' ? [root.uri] : []));
          pendingRoots.get(message.id)?.(uris);
          return;
        }
        if (isNotification(message)) {
          if (message.method === 'notifications/roots/list_changed') {
            rootsCache = undefined;
          }
          return;
        }
        if (!isRequest(message)) {
          deps.send(errorResponse(null, INVALID_REQUEST, 'Invalid request: expected a JSON-RPC 2.0 request or notification with a "method".'));
          return;
        }
        const params = isRecord(message.params) ? message.params : {};
        switch (message.method) {
          case 'initialize':
            protocolVersion = negotiateVersion(params.protocolVersion);
            clientHasRoots = isRecord(params.capabilities) && params.capabilities.roots !== undefined;
            deps.send(resultResponse(message.id, initializeResult(params.protocolVersion, deps.serverVersion)));
            return;
          case 'ping':
            deps.send(resultResponse(message.id, {}));
            return;
          case 'tools/list':
            deps.send(resultResponse(message.id, toolsListResult()));
            return;
          case 'tools/call':
            await handleToolsCall(message as Record<string, unknown> & { id: string | number });
            return;
          default:
            deps.send(errorResponse(message.id, METHOD_NOT_FOUND, `Method not found: ${message.method}`));
        }
      } catch (error) {
        deps.log(`internal error: ${error instanceof Error ? error.message : String(error)}`);
        if (isRequest(message)) {
          deps.send(resultResponse(message.id, errorToolResult('The persephone-vscode bridge failed internally. See its stderr output.')));
        }
      }
    },
  };
}
