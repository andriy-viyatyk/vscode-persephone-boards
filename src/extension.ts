import * as vscode from 'vscode';
import { registerAssociationCommands } from './associations/associationCommands';
import { createAssociationsGetter } from './associations/boardAssociationReader';
import { createVsCodeAssociationStore } from './associations/editorAssociationsSettings';
import { createAgentTree } from './agent/agentTree';
import { disposeVsCodeTerminalsPort } from './agent/vscode/terminalsPort';
import { createCallAdapter } from './agent/callAdapter';
import { registerDevInvokeHook } from './chatTool/devInvokeHook';
import { SeenKindsSession } from './agent/seenKindsSession';
import { registerPersephoneCallTool } from './chatTool/persephoneCallTool';
import { BoardRegistry } from './board/boardRegistry';
import { createVsCodeEnvironment } from './board/boardSources';
import { ProcessRegistry } from './execute/processRegistry';
import { BoardSettingsService } from './settings/boardSettingsService';
import { BoardStateStore } from './bridge/boardStateStore';
import { boardFeatures, buildBootMeta, themeKindName } from './bridge/bootContext';
import type { BridgeServices } from './bridge/bridgeMethods';
import { attachBoardBridge } from './host/boardBridgeAttach';
import { BoardEditorChoices } from './host/boardEditorChoices';
import { BoardEditorProvider, EDITOR_VIEW_TYPE } from './host/boardEditorProvider';
import { BoardHost } from './host/boardHost';
import { RETAIN_CONTEXT_WHEN_HIDDEN } from './host/boardLoader';
import { LivePanelRegistry } from './host/livePanelRegistry';
import type { BoardPanelHooks } from './host/boardPanelHooks';
import { registerOpenBoardCommand } from './host/openBoardCommand';
import { registerReopenAsTextCommand } from './host/reopenAsTextCommand';
import { GrantStore } from './permissions/grantStore';
import { PermissionService } from './permissions/permissionService';
import { registerResetPermissionsCommand } from './permissions/resetPermissionsCommand';
import { showPermissionToast, showTrustPrompt } from './permissions/trustPrompt';
import { createVsCodeTrustState } from './permissions/workspaceTrust';
import { SettingsPageController } from './settingsPage/settingsPageController';
import { registerSettingsPageCommands } from './settingsPage/settingsPageCommands';
import { createVsCodeSettingsPagePorts } from './settingsPage/settingsPagePorts';
import { registerSlotCommands } from './slots/slotCommands';
import { registerSlotViews } from './slots/slotViewProvider';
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
  const livePanels = new LivePanelRegistry();
  // Every process a board starts; its dispose (deactivation) kills them all, synchronously.
  const processes = new ProcessRegistry();
  // Setting values are per machine: never pass them to globalState.setKeysForSync.
  const settings = new BoardSettingsService(context.globalState, context.secrets);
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
    // Beside the board, so it stays visible and shows its own onChange live.
    settingsPage: { open: (entry) => settingsPages.open(entry, { beside: true }) },
    themeKind: () => themeKindName(vscode.window.activeColorTheme.kind),
    permissions,
  };
  const hooks: BoardPanelHooks = {
    beforeLoad: (entry, host) => permissions.ensure(entry, host.mode ?? 'ask'),
    headFragments: (entry, host) => [
      buildBootMeta({ themeKind: services.themeKind(), features: boardFeatures(host.kind, permissions.effective(entry), entry) }),
    ],
    networkAccess: (entry) => permissions.effective(entry).effective.network,
    attach: (panel, entry, host) =>
      attachBoardBridge(panel, entry, host, services, log, { processes, extensionVersion: String(context.extension.packageJSON.version) }),
  };
  const host = new BoardHost(registry, context.extensionUri, log, hooks, true, livePanels);
  const associationStore = createVsCodeAssociationStore();
  const associationsGetter = createAssociationsGetter(associationStore);
  const editorProvider = new BoardEditorProvider({
    registry,
    extensionUri: context.extensionUri,
    log,
    hooks,
    choices: new BoardEditorChoices(context.workspaceState),
    associations: associationsGetter,
    livePanels,
  });
  context.subscriptions.push(
    log,
    processes,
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
    host,
    registerOpenBoardCommand(host, registry),
    registerReopenAsTextCommand(EDITOR_VIEW_TYPE),
    ...registerAssociationCommands(registry, associationStore, log),
    // N editors per document are possible: supportsMultipleEditorsPerDocument does not apply to text editors.
    vscode.window.registerCustomEditorProvider(EDITOR_VIEW_TYPE, editorProvider, {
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
    context: { extensionUri: context.extensionUri, hooks, livePanels, log },
    workspaceState: context.workspaceState,
  });
  context.subscriptions.push(slots, ...registerSlotCommands(slots, registry), ...registerSettingsPageCommands(settingsPages, registry, slots));
  const trust = createVsCodeTrustState();
  const agentRoot = createAgentTree();
  const callAdapter = createCallAdapter({ root: agentRoot, isTrusted: () => trust.isTrusted(), session: new SeenKindsSession() });
  context.subscriptions.push(
    registerPersephoneCallTool(callAdapter, agentRoot, () => trust.isTrusted()),
    registerDevInvokeHook(context.extensionMode),
    { dispose: disposeVsCodeTerminalsPort },
  );
  log.info('Persephone Boards activated');
  await registry.refresh();
  // Registered after the first scan so the welcome view does not flash while it runs.
  const onAssociationsChanged = new vscode.EventEmitter<void>();
  const treeProvider = new BoardsTreeProvider(registry, undefined, associationsGetter, onAssociationsChanged.event, {
    describe: (entry) => permissions.describe(entry),
    onDidChange: permissions.onDidChange,
  });
  context.subscriptions.push(
    onAssociationsChanged,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('persephoneBoards.editorAssociations')) {
        onAssociationsChanged.fire();
      }
    }),
  );
  context.subscriptions.push(
    treeProvider,
    vscode.window.createTreeView('persephoneBoards.boards', { treeDataProvider: treeProvider, showCollapseAll: false }),
  );
}

export function deactivate(): void {}
