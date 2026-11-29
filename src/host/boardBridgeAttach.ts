import type * as childProcess from 'node:child_process';
import * as nodeFs from 'node:fs/promises';
import * as nodeOs from 'node:os';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { BoardBridge, type BridgeErrorInfo, type BridgeLog } from '../bridge/boardBridge';
import { BoardDocumentSync } from '../bridge/boardDocumentSync';
import { BRIDGE_METHODS, type BridgeMethod, type BridgeServices } from '../bridge/bridgeMethods';
import { HOST_BYTES_AS_BASE64, PERSEPHONE_CONTENT_EVENT, PERSEPHONE_VISIBILITY_EVENT, SETTINGS_CHANGE_EVENT } from '../bridge/protocol';
import { hostedFilePath } from '../bridge/hostedFile';
import { createPersephoneBusyMethods } from '../bridge/persephoneBusyMethods';
import { createPersephoneHostMethods } from '../bridge/persephoneHostMethods';
import { isContentHost } from '../board/contentHostGate';
import { createAppMethods } from '../bridge/appMethods';
import { createPersephoneSettingsMethods } from '../bridge/persephoneSettingsMethods';
import { createVarsMethods } from '../bridge/varsMethods';
import { createPersephoneExecuteMethods, type BoardJobsPort } from '../bridge/persephoneExecuteMethods';
import { createPersephoneCallMethods } from '../bridge/persephoneCallMethods';
import type { BoardCallPort } from '../agent/boardCall';
import { createPersephoneFetchMethods, type BoardFetchPort } from '../bridge/persephoneFetchMethods';
import { boardDataPath } from '../execute/boardDataPath';
import { JobSession } from '../execute/jobSession';
import { ProcessRegistry } from '../execute/processRegistry';
import type { TreeKiller } from '../execute/processRunner';
import type { LookupFunction } from '../network/checkedLookup';
import { FetchSession } from '../network/fetchSession';
import { createPersephoneFileMethods } from '../bridge/persephoneFileMethods';
import { createPersephoneOpenMethods, type ContentOpenerPort, type LinkOpenerPort } from '../bridge/persephoneOpenMethods';
import { BoardFileAccess } from '../files/boardFileAccess';
import type { CommonFolderRoots } from '../files/commonFolders';
import { createVsCodeFileDialogs, type FileDialogsPort } from '../files/fileDialogs';
import type { TrashPort } from '../files/fileOps';
import { FolderCursorStore } from '../files/folderCursors';
import { FolderLister } from '../files/folderListing';
import { PathWatchHub, type WatcherSource } from '../files/pathWatchHub';
import { vsCodeRememberPrompt, type RememberPromptPort } from '../files/rememberPrompt';
import { createVsCodeWatcherSource } from '../files/watcherSource';
import { VsCodeContentOpener } from '../opening/contentOpener';
import { VsCodeLinkOpener } from '../opening/linkOpener';
import type { BoardBusyState, BusyHandle } from './boardBusyState';
import { BoardNotifier } from './boardNotifier';
import type { BoardHostContext } from './boardPanelHooks';
import type { PageVisibilitySource } from './pageVisibilitySource';

export interface AttachOptions {
  /** The extension's busy registry (US-065); without it the page's busy flag is private and nothing observes it. */
  busy?: BoardBusyState;
  /** Test seam for the content-change debounce. */
  documentDebounceMs?: number;
  /** Test seam: extra methods appended to the method table. `extension.ts` never passes it. */
  extraMethods?: readonly BridgeMethod[];
  /** Every live run of every panel (the extension's one registry, killed on deactivation). Default: a private one. */
  processes?: ProcessRegistry;
  /** Test seam for the `persephone.execute` jobs: platform, fake spawn / killer, output flush interval. */
  execute?: {
    platform?: NodeJS.Platform;
    spawn?: typeof childProcess.spawn;
    killer?: TreeKiller;
    flushMs?: number;
    /** The flow-control window of `persephone.execute` output. */
    windowHigh?: number;
    windowLow?: number;
  };
  /** The extension's global storage folder: `PERSEPHONE_BOARD_DATA` of a job is a per-board folder below it (not set without it). */
  boardDataRoot?: string;
  /** Version of this extension, for the default `user-agent` of `persephone.fetch` (`extension.ts` passes it). */
  extensionVersion?: string;
  /** Test seam for `persephone.fetch`: a replacement `lookup` and the proxy hint. */
  network?: { lookup?: LookupFunction; proxyHint?: () => boolean };
  /** The ports behind the file and opening members of `window.persephone` (US-041); `extension.ts` passes the real ones, tests pass fakes. */
  files?: {
    dialogs?: FileDialogsPort;
    prompt?: RememberPromptPort;
    trash?: TrashPort;
    link?: LinkOpenerPort;
    content?: ContentOpenerPort;
    watcherSource?: WatcherSource;
    platform?: NodeJS.Platform;
  };
  /** `persephone.call` (US-054): read per call, because the agent tree is built after the panels' bridges. No port answers `Persephone host is unavailable.` */
  boardCall?: () => BoardCallPort | undefined;
  /** Receives every failed bridge call of this page (the debug buffer; `extension.ts` passes it). */
  onBridgeError?: (info: BridgeErrorInfo) => void;
}

/** Dialog start folders when the host did not supply the real ones (tests): the VS Code user folder is unknown. */
function fallbackDialogRoots(): CommonFolderRoots {
  return { home: nodeOs.homedir(), tmp: nodeOs.tmpdir(), userData: nodeOs.tmpdir(), appData: nodeOs.tmpdir(), appRoot: vscode.env.appRoot };
}

/** A proxy looks configured: the `http.proxy` setting or a proxy environment variable. */
export function proxyLooksConfigured(): boolean {
  const setting = vscode.workspace.getConfiguration('http').get<string>('proxy');
  if (typeof setting === 'string' && setting.trim() !== '') {
    return true;
  }
  return ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].some((name) => (process.env[name] ?? '') !== '');
}

/** Builds the page's bridge; only a content host also gets a document sync (tabs, views and simple editors do not). */
export function attachBoardBridge(
  panel: Pick<vscode.WebviewPanel, 'webview'> & { readonly visibility?: PageVisibilitySource },
  entry: BoardEntry,
  host: BoardHostContext,
  services: BridgeServices,
  log: BridgeLog,
  options: AttachOptions = {},
): vscode.Disposable {
  // The ports below post through the bridge, which needs them to be built: assigned once, after them.
  // eslint-disable-next-line prefer-const
  let bridge: BoardBridge;
  const extraMethods = options.extraMethods ?? [];

  // `persephone.execute` jobs share one registry of all panels (deactivation kills it); the session is allocated on first use.
  const processes = options.processes ?? new ProcessRegistry();
  const platform = options.execute?.platform ?? process.platform;
  let jobs: JobSession | undefined;
  const ensureJobs = (): JobSession =>
    (jobs ??= new JobSession({
      boardName: entry.name,
      registry: processes,
      post: (event, data) => bridge.post(event, data),
      isAllowed: () => services.permissions.effective(entry).allows('execute'),
      explainDenial: () => services.permissions.effective(entry).explainDenial('execute'),
      log,
      boardFolder: entry.folder.scheme === 'file' ? entry.folder.fsPath : undefined,
      boardDataPath: options.boardDataRoot === undefined ? undefined : boardDataPath(options.boardDataRoot, entry.id),
      platform,
      spawn: options.execute?.spawn,
      killer: options.execute?.killer,
      flushMs: options.execute?.flushMs,
      windowHigh: options.execute?.windowHigh,
      windowLow: options.execute?.windowLow,
      bytesAsBase64: HOST_BYTES_AS_BASE64,
    }));
  const jobsPort: BoardJobsPort = {
    start: (request) => ensureJobs().start(request),
    stdin: (jobId, data) => jobs?.stdin(jobId, data),
    endStdin: (jobId) => jobs?.endStdin(jobId),
    kill: (jobId, signal) => jobs?.kill(jobId, signal),
    ack: (jobId, bytes) => jobs?.ack(jobId, bytes),
    list: () => jobs?.list() ?? [],
  };
  // `persephone.fetch` is allocated on its first call; nothing is shared between panels.
  let network: FetchSession | undefined;
  const ensureNetwork = (): FetchSession =>
    (network ??= new FetchSession({
      boardName: entry.name,
      log,
      isAllowed: () => services.permissions.effective(entry).allows('network'),
      userAgent: `PersephoneBoards/${options.extensionVersion ?? '0'}`,
      lookup: options.network?.lookup,
      proxyHint: options.network?.proxyHint ?? proxyLooksConfigured,
    }));
  const persephoneFetchPort: BoardFetchPort = {
    fetchBinary: (request, mode) => ensureNetwork().fetchBinary(request, mode),
    cancel: (id) => network?.cancel(id) ?? false,
  };
  // The file and opening members of `window.persephone` (US-041). The access object is cheap; the watch hub is allocated on first use.
  const filePlatform = options.files?.platform ?? process.platform;
  const fileAccess = new BoardFileAccess({
    boardRoot: () => entry.folder.fsPath,
    grant: () => services.permissions.effective(entry),
    picks: services.permissions.picks(entry),
    hostedFilePath: () => (host.kind === 'editor' ? hostedFilePath(host.document.uri) : undefined),
    probe: { realpath: (path) => nodeFs.realpath(path), stat: (path) => nodeFs.stat(path) },
    platform: filePlatform,
  });
  const folderCursors = new FolderCursorStore();
  let watchHub: PathWatchHub | undefined;
  const ensureWatchHub = (): PathWatchHub =>
    (watchHub ??= new PathWatchHub({
      access: fileAccess,
      grant: () => services.permissions.effective(entry),
      source: options.files?.watcherSource ?? createVsCodeWatcherSource(),
      timers: { set: (callback, ms) => setTimeout(callback, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
      platform: filePlatform,
      post: (event, data) => bridge.post(event, data),
      log,
    }));
  const permissionSubscription: vscode.Disposable = services.permissions.onDidChange?.((change) => {
    if (change.matches(entry)) {
      watchHub?.recheckAll();
    }
  }) ?? { dispose: () => undefined };
  const fileMethods = createPersephoneFileMethods({
    access: fileAccess,
    lister: new FolderLister(fileAccess, folderCursors, filePlatform),
    watches: ensureWatchHub,
    dialogs: options.files?.dialogs ?? createVsCodeFileDialogs({ get: () => undefined, update: () => Promise.resolve() }, fallbackDialogRoots()),
    prompt: options.files?.prompt ?? vsCodeRememberPrompt,
    trash: options.files?.trash ?? { trash: (path) => Promise.resolve(vscode.workspace.fs.delete(vscode.Uri.file(path), { useTrash: true })) },
    rememberPath: (kind, path) => services.permissions.rememberPath(entry, kind, path),
    boardName: entry.name,
    boardFolder: entry.folder.fsPath,
    platform: filePlatform,
    log,
  });
  const openMethods = createPersephoneOpenMethods({
    link: options.files?.link ?? new VsCodeLinkOpener(),
    content: options.files?.content ?? new VsCodeContentOpener(),
  });
  // `setBoardBusy` (US-065): the flag lives on the host, so it outlives reloads of this webview and dies with it.
  const noBusyHandle = (): BusyHandle => {
    let value = false;
    return { get: () => value, set: (busy) => void (value = busy), dispose: () => void (value = false) };
  };
  const busyHandle: BusyHandle = options.busy?.panel(entry.key) ?? noBusyHandle();
  // A new page has no run handles: whatever the old page started is killed (and reports nothing).
  const hooks = {
    onError: options.onBridgeError,
    onPageStart: () => {
      watchHub?.dropAll();
      folderCursors.clear();
      if (busyHandle.get() && services.permissions.effective(entry).allows('execute')) {
        jobs?.detachAll('page reload');
      } else {
        jobs?.killAll('page reload', { silent: true });
      }
      network?.killAll('page reload', { silent: true });
    },
  };
  const fsDisposable: vscode.Disposable = {
    dispose: () => {
      watchHub?.dispose();
      folderCursors.clear();
      permissionSubscription.dispose();
    },
  };
  const executeDisposable: vscode.Disposable = {
    dispose: () => {
      busyHandle.dispose();
      jobs?.dispose();
      network?.dispose();
    },
  };
  // Only boards with declarations listen; the subscription lives and dies with this panel.
  const settingsSubscription: vscode.Disposable =
    (entry.manifest?.manifest.settings.length ?? 0) > 0
      ? services.settings.onDidChange((event) => {
          if (event.boardId === entry.id) {
            bridge.post(SETTINGS_CHANGE_EVENT, { changes: event.changes });
          }
        })
      : { dispose: () => undefined };
  // `window.persephone` host halves (US-039): settings, and (when the host supplies the ports) vars, notify and clipboard.
  const persephoneMethods: BridgeMethod[] = [
    ...createPersephoneSettingsMethods({ readStored: (target, id) => services.settings.readStored(target, id) }),
    ...(services.persephone
      ? [
          ...createVarsMethods(services.persephone.vars),
          ...createAppMethods({
            notifier: new BoardNotifier(entry.name, services.persephone.window, log),
            clipboard: services.persephone.clipboard,
          }),
        ]
      : []),
  ];
  const baseMethods = [
    ...BRIDGE_METHODS,
    ...persephoneMethods,
    ...fileMethods,
    ...openMethods,
    ...createPersephoneExecuteMethods(jobsPort),
    ...createPersephoneFetchMethods(persephoneFetchPort),
    ...createPersephoneCallMethods(options.boardCall ?? (() => undefined)),
  ];
  // `persephone.page.visible` follows the host's panel or view; the subscription lives and dies with this panel.
  const visibility = panel.visibility;
  const visibilitySubscription: vscode.Disposable =
    visibility?.onDidChange((visible) => bridge.post(PERSEPHONE_VISIBILITY_EVENT, { visible })) ?? { dispose: () => undefined };

  const contentHost = host.kind === 'editor' && isContentHost(host.kind, entry.manifest?.manifest);
  // The document sync exists only for a content host; a simple editor board gets the file path and no content methods.
  const sync =
    host.kind === 'editor' && contentHost
      ? new BoardDocumentSync(host.document, {
          debounceMs: options.documentDebounceMs,
          log,
          onContent: (change) => bridge.post(PERSEPHONE_CONTENT_EVENT, change),
        })
      : undefined;
  const pageMethods = createPersephoneHostMethods({
    hostedFilePath: () => (host.kind === 'editor' ? hostedFilePath(host.document.uri) : undefined),
    contentHost: sync,
    visible: () => visibility?.visible ?? true,
    busy: () => !contentHost && busyHandle.get(),
    log,
  });
  const busyMethods = createPersephoneBusyMethods({ set: (busy) => busyHandle.set(busy), contentHost, log });
  bridge = new BoardBridge(panel.webview, entry, [...baseMethods, ...pageMethods, ...busyMethods, ...extraMethods], services, log, hooks);
  return vscode.Disposable.from(bridge, ...(sync ? [sync] : []), settingsSubscription, fsDisposable, executeDisposable, visibilitySubscription);
}
