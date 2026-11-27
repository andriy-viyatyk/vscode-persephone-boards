import type * as childProcess from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { BoardBridge, type BridgeLog } from '../bridge/boardBridge';
import { BoardDocumentSync } from '../bridge/boardDocumentSync';
import { boardFeatures } from '../bridge/bootContext';
import { BRIDGE_METHODS, type BridgeMethod, type BridgeServices } from '../bridge/bridgeMethods';
import { createDocumentMethods } from '../bridge/documentMethods';
import { createExecuteMethods, type BoardExecutePort } from '../bridge/executeMethods';
import { createFsMethods, type BoardFsPort } from '../bridge/fsMethods';
import { resolveRunPaths } from '../execute/executePaths';
import { ExecuteSession } from '../execute/executeSession';
import { ProcessRegistry } from '../execute/processRegistry';
import type { TreeKiller } from '../execute/processRunner';
import { BoardFs } from '../fs/boardFs';
import { PathGuard } from '../fs/pathGuard';
import { createWorkspaceRootsProvider, type FsRootsProvider } from '../fs/workspaceRoots';
import type { BoardHostContext } from './boardPanelHooks';

export interface AttachOptions {
  /** Test seam for the document event debounce. */
  documentDebounceMs?: number;
  /** Test seam: extra methods appended to the method table. `extension.ts` never passes it. */
  extraMethods?: readonly BridgeMethod[];
  /** Test seam: the folders the `fs` scopes reach (default: the open workspace folders). `extension.ts` never passes it. */
  fsRoots?: FsRootsProvider;
  /** Test seam for the `fs.change` debounce. */
  fsWatchDebounceMs?: number;
  /** Every live run of every panel (the extension's one registry, killed on deactivation). Default: a private one. */
  processes?: ProcessRegistry;
  /** Test seam for the `execute` runs: platform, fake spawn / killer, output flush interval. */
  execute?: {
    platform?: NodeJS.Platform;
    spawn?: typeof childProcess.spawn;
    killer?: TreeKiller;
    flushMs?: number;
  };
}

/** Builds the panel's bridge; editor panels also get the `document` methods and their sync. */
export function attachBoardBridge(
  panel: Pick<vscode.WebviewPanel, 'webview'>,
  entry: BoardEntry,
  host: BoardHostContext,
  services: BridgeServices,
  log: BridgeLog,
  options: AttachOptions = {},
): vscode.Disposable {
  // Evaluated per `hello`, so a reload (or a grant change) never leaves a stale list.
  const panelServices: BridgeServices = {
    ...services,
    features: () => boardFeatures(host.kind, services.permissions.effective(entry)),
  };
  let bridge: BoardBridge;
  const extraMethods = options.extraMethods ?? [];
  const roots = options.fsRoots ?? createWorkspaceRootsProvider();

  // `fs` is allocated on its first call: panels of boards without it create nothing and subscribe to nothing.
  let boardFs: BoardFs | undefined;
  const ensureFs = (): BoardFs =>
    (boardFs ??= new BoardFs({
      entry,
      roots,
      post: (event, data) => bridge.post(event, data),
      isAllowed: () => services.permissions.effective(entry).allows('fs.read'),
      log,
      watchDebounceMs: options.fsWatchDebounceMs,
    }));
  const fsPort: BoardFsPort = {
    info: (access) => ensureFs().info(access),
    stat: (access, path) => ensureFs().stat(access, path),
    readDirectory: (access, path) => ensureFs().readDirectory(access, path),
    findFiles: (access, params) => ensureFs().findFiles(access, params),
    readText: (access, path, maxBytes) => ensureFs().readText(access, path, maxBytes),
    writeText: (access, path, text, createParents) => ensureFs().writeText(access, path, text, createParents),
    watch: (access, pattern, base) => ensureFs().watch(access, pattern, base),
    unwatch: (watchId) => boardFs?.unwatch(watchId),
    openInEditor: (access, path, openOptions) => ensureFs().openInEditor(access, path, openOptions),
  };
  // `execute` is allocated on its first call too. The registry is shared by all panels (deactivation kills it).
  const processes = options.processes ?? new ProcessRegistry();
  const platform = options.execute?.platform ?? process.platform;
  let execute: ExecuteSession | undefined;
  const ensureExecute = (): ExecuteSession => {
    if (execute) {
      return execute;
    }
    const guard = new PathGuard(
      { realpath: (path) => nodeFs.realpath(path), lstat: (path) => nodeFs.lstat(path) },
      { boardRoot: () => roots.boardRoot(entry), workspaceRoots: () => roots.workspaceRoots() },
      platform,
      (message) => log.warn(message),
    );
    execute = new ExecuteSession({
      boardName: entry.name,
      registry: processes,
      post: (event, data) => bridge.post(event, data),
      isAllowed: () => services.permissions.effective(entry).allows('execute'),
      log,
      resolve: (request) =>
        resolveRunPaths(request, {
          guard,
          roots: { workspaceRoots: () => roots.workspaceRoots() },
          platform,
          stat: (path) => nodeFs.stat(path),
          warn: (message) => log.warn(message),
        }),
      folders: () => roots.workspaceRoots().map((root) => root.name),
      platform,
      spawn: options.execute?.spawn,
      killer: options.execute?.killer,
      flushMs: options.execute?.flushMs,
    });
    return execute;
  };
  const executePort: BoardExecutePort = {
    info: () => ensureExecute().info(),
    run: (request) => ensureExecute().start(request),
    cancel: (id) => execute?.cancel(id) ?? false,
  };
  // A new page has no run handles: whatever the old page started is killed (and reports nothing).
  const hooks = {
    onPageStart: () => {
      boardFs?.dropWatches();
      execute?.killAll('page reload', { silent: true });
    },
  };
  const fsDisposable: vscode.Disposable = { dispose: () => boardFs?.dispose() };
  const executeDisposable: vscode.Disposable = { dispose: () => execute?.dispose() };
  const baseMethods = [...BRIDGE_METHODS, ...createFsMethods(fsPort), ...createExecuteMethods(executePort, { platform })];

  if (host.kind === 'tab') {
    bridge = new BoardBridge(panel.webview, entry, [...baseMethods, ...extraMethods], panelServices, log, hooks);
    return vscode.Disposable.from(bridge, fsDisposable, executeDisposable);
  }
  const sync = new BoardDocumentSync(host.document, (event, data) => bridge.post(event, data), {
    debounceMs: options.documentDebounceMs,
    folders: options.fsRoots ? () => roots.workspaceRoots() : undefined,
    log,
  });
  bridge = new BoardBridge(
    panel.webview,
    entry,
    [...baseMethods, ...createDocumentMethods(sync), ...extraMethods],
    panelServices,
    log,
    hooks,
  );
  return vscode.Disposable.from(bridge, sync, fsDisposable, executeDisposable);
}
