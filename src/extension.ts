import * as vscode from 'vscode';
import { registerAssociationCommands } from './associations/associationCommands';
import { AutoDefaultEditor } from './associations/autoDefaultEditor';
import { createVsCodeAutoDefaultPorts } from './associations/autoDefaultEditorVsCode';
import { AutoDefaultLedger } from './associations/autoDefaultLedger';
import { createAssociationsGetter } from './associations/boardAssociationReader';
import { defaultMasksByBoard } from './associations/defaultEditorMarker';
import { createVsCodeAssociationStore, effectiveWorkbenchAssociations } from './associations/editorAssociationsSettings';
import { createAgentTree } from './agent/agentTree';
import { createVsCodeBoardsPort } from './agent/vscode/boardsPort';
import { createPageReloader } from './agent/vscode/pageReloader';
import { createVsCodePagesPort } from './agent/vscode/pagesPort';
import { disposeVsCodeTerminalsPort } from './agent/vscode/terminalsPort';
import { createVsCodeScreenPort } from './agent/vscode/screenPort';
import { createVsCodeTestInstancePort, disposeVsCodeTestInstancePort } from './agent/vscode/testInstancePort';
import { createBoardCallPort, type BoardCallPort } from './agent/boardCall';
import { createCallAdapter } from './agent/callAdapter';
import { classifyCall } from './agent/callClassifier';
import { registerForwardHook } from './vision/forwardHook';
import { registerDevInvokeHook } from './chatTool/devInvokeHook';
import { SeenKindsSession } from './agent/seenKindsSession';
import { ExtensionSettingsController } from './extensionSettings/extensionSettingsController';
import { registerExtensionSettingsCommands } from './extensionSettings/extensionSettingsCommands';
import { createVsCodeExtensionSettingsPorts } from './extensionSettings/extensionSettingsPorts';
import { registerMcpServer } from './mcp/mcpServerController';
import { registerSetupMcpCommand } from './mcp/setup/setupMcpCommand';
import { registerPersephoneCallTool } from './chatTool/persephoneCallTool';
import { registerAddBoard } from './boardInstall/addBoardVsCode';
import { BoardRegistry } from './board/boardRegistry';
import { createVsCodeEnvironment } from './board/boardSources';
import { ProcessRegistry } from './execute/processRegistry';
import { BoardSettingsService } from './settings/boardSettingsService';
import { BoardStateStore } from './bridge/boardStateStore';
import { themeKindName } from './bridge/themeKindName';
import type { BridgeServices } from './bridge/bridgeMethods';
import { createVsCodeFileDialogs, commonFolderRoots } from './files/fileDialogs';
import { VsCodeLinkOpener } from './opening/linkOpener';
import { attachBoardBridge } from './host/boardBridgeAttach';
import { BoardEditorChoices } from './host/boardEditorChoices';
import { BINARY_EDITOR_VIEW_TYPE, TEXT_EDITOR_VIEW_TYPE } from './board/boardEditorViewType';
import { BinaryBoardEditorProvider } from './host/binaryBoardEditorProvider';
import { BoardEditorProvider, quickPickBoard } from './host/boardEditorProvider';
import { createPersephoneBootFragment } from './host/persephoneBootFragment';
import { createVsCodePersephoneServices } from './host/persephonePorts';
import { BoardHost } from './host/boardHost';
import { RETAIN_CONTEXT_WHEN_HIDDEN } from './host/boardLoader';
import { PageRegistry } from './debug/pageRegistry';
import { LivePanelRegistry } from './host/livePanelRegistry';
import type { BoardPanelHooks } from './host/boardPanelHooks';
import { registerOpenBoardCommand } from './host/openBoardCommand';
import { registerReopenAsTextCommand } from './host/reopenAsTextCommand';
import { GrantStore } from './permissions/grantStore';
import { PermissionService } from './permissions/permissionService';
import { registerResetPermissionsCommand } from './permissions/resetPermissionsCommand';
import { showPermissionToast, showTrustPrompt } from './permissions/trustPrompt';
import { createVsCodeTrustState } from './permissions/workspaceTrust';
import { loadAiVision } from './agent/aiVisionLoader';
import { SettingsPageController } from './settingsPage/settingsPageController';
import { registerSettingsPageCommands } from './settingsPage/settingsPageCommands';
import { createVsCodeSettingsPagePorts } from './settingsPage/settingsPagePorts';
import { registerSlotCommands } from './slots/slotCommands';
import { registerSlotViews } from './slots/slotViewProvider';
import { BoardDecorationProvider } from './views/boardDecoration';
import { BusyBadge } from './views/busyBadge';
import { BoardBusyState } from './host/boardBusyState';
import { BoardsTreeProvider } from './views/boardsTreeProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel('Persephone Boards', { log: true });
  const environment = createVsCodeEnvironment(context.globalStorageUri);
  const registry = new BoardRegistry(environment, log);
  // Grants are per machine and path: never pass them to globalState.setKeysForSync.
  const permissions = new PermissionService({
    store: new GrantStore(context.globalState),
    trust: createVsCodeTrustState(),
    prompt: showTrustPrompt,
    toast: showPermissionToast,
    log,
  });
  // The file and opening members of `window.persephone`: dialog memory per workspace; temp PNGs of `openRawLink` die with the extension.
  const linkOpener = new VsCodeLinkOpener();
  const fileDialogs = createVsCodeFileDialogs(context.workspaceState, commonFolderRoots(context.globalStorageUri));
  const livePanels = new LivePanelRegistry();
  // Live board pages and their debug buffers; the agent reaches them through the boards node.
  // `aiVision` loads the ESM library for board models; trust gates their methods and assignments a second time.
  const pageTrust = createVsCodeTrustState();
  const pages = new PageRegistry({ aiVision: loadAiVision, isTrusted: () => pageTrust.isTrusted() });
  // Every process a board starts; its dispose (deactivation) kills them all, synchronously.
  const processes = new ProcessRegistry();
  // Setting values are per machine: never pass them to globalState.setKeysForSync.
  const settings = new BoardSettingsService(context.globalState);
  const settingsPages = new SettingsPageController({
    registry,
    settings,
    permissions,
    livePanels,
    ports: createVsCodeSettingsPagePorts(context.extensionUri),
    log,
  });
  const services: BridgeServices = {
    state: new BoardStateStore(context.globalState),
    settings,
    themeKind: () => themeKindName(vscode.window.activeColorTheme.kind),
    permissions,
    persephone: createVsCodePersephoneServices(context.secrets),
  };
  const persephoneBoot = createPersephoneBootFragment({ language: () => vscode.env.language, themeKind: () => services.themeKind(), log });
  // `persephone.call` of a board (US-054): the agent tree below is built after the panels' bridges, so the port is assigned later.
  // eslint-disable-next-line prefer-const
  let boardCall: BoardCallPort | undefined;
  const busyState = new BoardBusyState();
  const hooks: BoardPanelHooks = {
    beforeLoad: (entry, host) => permissions.ensure(entry, host.mode ?? 'ask'),
    themeKind: () => services.themeKind(),
    headFragments: async (entry) => [await persephoneBoot(entry)],
    attach: (panel, entry, host, page) =>
      attachBoardBridge(panel, entry, host, services, log, {
        processes,
        busy: busyState,
        files: { dialogs: fileDialogs, link: linkOpener },
        extensionVersion: String(context.extension.packageJSON.version),
        boardDataRoot: context.globalStorageUri.fsPath,
        boardCall: () => boardCall,
        onBridgeError: page ? (info) => page.recordBridgeError(info) : undefined,
      }),
  };
  const host = new BoardHost(registry, context.extensionUri, log, hooks, true, livePanels, pages);
  const associationStore = createVsCodeAssociationStore();
  const associationsGetter = createAssociationsGetter(associationStore);
  // Which masks the automatic default-editor pass has handled: per machine, never synced.
  const autoLedger = new AutoDefaultLedger(context.globalState);
  const autoDefault = new AutoDefaultEditor({
    registry,
    store: associationStore,
    ledger: autoLedger,
    trust: pageTrust,
    log,
    ...createVsCodeAutoDefaultPorts(registry, pageTrust),
  });
  const editorChoices = new BoardEditorChoices(context.workspaceState);
  const editorProvider = new BoardEditorProvider({
    registry,
    extensionUri: context.extensionUri,
    log,
    hooks,
    choices: editorChoices,
    associations: associationsGetter,
    workbenchAssociations: () => effectiveWorkbenchAssociations(associationStore),
    livePanels,
    pages,
  });
  const binaryProvider = new BinaryBoardEditorProvider({
    registry,
    choices: editorChoices,
    associations: associationsGetter,
    pickBoard: quickPickBoard,
    workbenchAssociations: () => effectiveWorkbenchAssociations(associationStore),
    context: { extensionUri: context.extensionUri, hooks, livePanels, pages, log },
  });
  context.subscriptions.push(
    log,
    processes,
    linkOpener,
    pages,
    settings,
    settingsPages,
    permissions,
    permissions.onDidChange((change) => {
      if (change.reloadMode) {
        void livePanels.reloadWhere(change.matches, change.reloadMode);
      }
    }),
    registerResetPermissionsCommand(permissions, () => registry.list()),
    environment,
    registry,
    autoDefault,
    host,
    registerOpenBoardCommand(host, registry),
    registerReopenAsTextCommand([TEXT_EDITOR_VIEW_TYPE, BINARY_EDITOR_VIEW_TYPE]),
    ...registerAssociationCommands(registry, associationStore, autoLedger, log),
    // N editors per document are possible: supportsMultipleEditorsPerDocument does not apply to text editors.
    vscode.window.registerCustomEditorProvider(TEXT_EDITOR_VIEW_TYPE, editorProvider, {
      webviewOptions: { retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN },
    }),
    // Read-only editor for simple boards (binary files); one editor per file (supportsMultipleEditorsPerDocument left false).
    vscode.window.registerCustomEditorProvider(BINARY_EDITOR_VIEW_TYPE, binaryProvider, {
      webviewOptions: { retainContextWhenHidden: RETAIN_CONTEXT_WHEN_HIDDEN },
    }),
    vscode.commands.registerCommand('persephoneBoards.refresh', async () => {
      await registry.refresh();
      log.info(`persephoneBoards.refresh: ${registry.list().length} board(s)`);
    }),
  );
  // Slot choices and context keys do not depend on the registry: apply them before the first scan.
  const slots = await registerSlotViews({
    registry,
    context: { extensionUri: context.extensionUri, hooks, livePanels, pages, log },
    workspaceState: context.workspaceState,
  });
  context.subscriptions.push(slots, ...registerSlotCommands(slots, registry), ...registerSettingsPageCommands(settingsPages, registry, slots));
  const trust = createVsCodeTrustState();
  const testInstance = createVsCodeTestInstancePort({
    extensionPath: context.extensionPath,
    storagePath: context.globalStorageUri.fsPath,
    log: (message) => log.info(message),
  });
  const pageReloader = createPageReloader({ pages, registry, host });
  const pagesPort = createVsCodePagesPort({ pages, reloader: pageReloader });
  const agentRoot = createAgentTree(undefined, {
    boards: createVsCodeBoardsPort({
      registry,
      host,
      pages,
      permissions,
      slots,
      associations: { store: associationStore, current: associationsGetter },
      ledger: autoLedger,
      afterRegistered: () => autoDefault.reconcile(),
      choices: editorChoices,
      extensionUri: context.extensionUri,
      locations: {
        workspace: () => vscode.workspace.workspaceFolders?.[0]?.uri,
        user: () => vscode.Uri.joinPath(context.globalStorageUri, 'boards'),
      },
      reloader: pageReloader,
    }),
    pages: pagesPort,
    testInstance: testInstance.port,
    screen: createVsCodeScreenPort({ launcher: testInstance.launcher, testInstance: testInstance.port }),
  });
  boardCall = createBoardCallPort({ root: agentRoot, isTrusted: () => trust.isTrusted() });
  // `pageLookup` names the board in the untrusted envelope around results under `pages["pN"].app`.
  const callAdapter = createCallAdapter({ root: agentRoot, isTrusted: () => trust.isTrusted(), session: new SeenKindsSession(), pageLookup: (id) => pagesPort.get(id) });
  // Only a window the launcher started (token in its environment) gets the hook; it has its own seen-kinds session.
  const forwardAdapter = createCallAdapter({ root: agentRoot, isTrusted: () => trust.isTrusted(), session: new SeenKindsSession(), pageLookup: (id) => pagesPort.get(id) });
  // Off until `persephoneBoards.mcp.enabled`; its adapter is its own (a second transport over the same tree).
  const mcpServer = registerMcpServer({
    root: agentRoot,
    isTrusted: () => trust.isTrusted(),
    pageLookup: (id) => pagesPort.get(id),
    log: (message) => log.info(message),
    extensionVersion: String(context.extension.packageJSON.version),
    extensionPath: context.extensionPath,
  });
  const extensionSettings = new ExtensionSettingsController({
    registry,
    mcp: mcpServer,
    associationStore,
    ports: createVsCodeExtensionSettingsPorts({
      extensionUri: context.extensionUri,
      extensionPath: context.extensionPath,
      extensionId: context.extension.id,
      log: (message) => log.info(message),
    }),
    log,
  });
  context.subscriptions.push(
    registerForwardHook({
      env: process.env,
      target: { classify: (input) => classifyCall(input, agentRoot), invoke: (input, options) => forwardAdapter.invoke(input, options) },
      globalObject: globalThis as unknown as Record<string, unknown>,
      log: (message) => log.info(message),
    }),
    registerPersephoneCallTool(callAdapter, agentRoot, () => trust.isTrusted()),
    mcpServer,
    extensionSettings,
    registerExtensionSettingsCommands(extensionSettings),
    registerSetupMcpCommand({ extensionPath: context.extensionPath, log: (message) => log.info(message) }),
    registerDevInvokeHook(context.extensionMode),
    { dispose: disposeVsCodeTerminalsPort },
    { dispose: testInstance.dispose },
  );
  log.info('Persephone Boards activated');
  await registry.refresh();
  // Existing boards (also those created or edited while VS Code was closed) become default editors; later changes trigger the pass themselves.
  await autoDefault.reconcile();
  // Registered after the first scan so the welcome view does not flash while it runs.
  const onAssociationsChanged = new vscode.EventEmitter<void>();
  // Offer to add a not-listed board-manifest.json folder, the Add / Remove commands and the per-board menu context.
  const addBoard = registerAddBoard({ registry, globalStorage: context.globalStorageUri, log });
  context.subscriptions.push(...addBoard.disposables);
  const treeProvider = new BoardsTreeProvider(
    registry,
    undefined,
    () => defaultMasksByBoard({ entries: registry.list(), boardMap: associationsGetter(), workbench: effectiveWorkbenchAssociations(associationStore) }),
    onAssociationsChanged.event,
    { describe: (entry) => permissions.describe(entry), onDidChange: permissions.onDidChange },
    { origin: (entry) => addBoard.originSource.origin(entry), onDidChange: addBoard.originSource.onDidChange },
    busyState,
  );
  context.subscriptions.push(
    onAssociationsChanged,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('persephoneBoards.editorAssociations') || event.affectsConfiguration('workbench.editorAssociations')) {
        onAssociationsChanged.fire();
      }
    }),
  );
  const treeView = vscode.window.createTreeView('persephoneBoards.boards', { treeDataProvider: treeProvider, showCollapseAll: false });
  const decorations = new BoardDecorationProvider(busyState);
  context.subscriptions.push(
    treeProvider,
    treeView,
    decorations,
    vscode.window.registerFileDecorationProvider(decorations),
    new BusyBadge(treeView, busyState),
  );
  await addBoard.start();
}

export function deactivate(): void {
  disposeVsCodeTestInstancePort();
}
