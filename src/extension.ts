import * as vscode from 'vscode';
import { registerAssociationCommands } from './associations/associationCommands';
import { createAssociationsGetter } from './associations/boardAssociationReader';
import { createVsCodeAssociationStore } from './associations/editorAssociationsSettings';
import { BoardRegistry } from './board/boardRegistry';
import { createVsCodeEnvironment } from './board/boardSources';
import { BoardStateStore } from './bridge/boardStateStore';
import { buildBootMeta, featuresForHost, themeKindName } from './bridge/bootContext';
import type { BridgeServices } from './bridge/bridgeMethods';
import { attachBoardBridge } from './host/boardBridgeAttach';
import { BoardEditorChoices } from './host/boardEditorChoices';
import { BoardEditorProvider, EDITOR_VIEW_TYPE } from './host/boardEditorProvider';
import { BoardHost } from './host/boardHost';
import { RETAIN_CONTEXT_WHEN_HIDDEN } from './host/boardLoader';
import type { BoardPanelHooks } from './host/boardPanelHooks';
import { registerOpenBoardCommand } from './host/openBoardCommand';
import { registerReopenAsTextCommand } from './host/reopenAsTextCommand';
import { BoardsTreeProvider } from './views/boardsTreeProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel('Persephone Boards', { log: true });
  const environment = createVsCodeEnvironment(context.globalStorageUri);
  const registry = new BoardRegistry(environment, log);
  const services: BridgeServices = {
    state: new BoardStateStore(context.globalState),
    themeKind: () => themeKindName(vscode.window.activeColorTheme.kind),
  };
  const hooks: BoardPanelHooks = {
    headFragments: (_entry, host) => [
      buildBootMeta({ themeKind: services.themeKind(), features: featuresForHost(host.kind) }),
    ],
    attach: (panel, entry, host) => attachBoardBridge(panel, entry, host, services, log),
  };
  const host = new BoardHost(registry, context.extensionUri, log, hooks);
  const associationStore = createVsCodeAssociationStore();
  const associationsGetter = createAssociationsGetter(associationStore);
  const editorProvider = new BoardEditorProvider({
    registry,
    extensionUri: context.extensionUri,
    log,
    hooks,
    choices: new BoardEditorChoices(context.workspaceState),
    associations: associationsGetter,
  });
  context.subscriptions.push(
    log,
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
  log.info('Persephone Boards activated');
  await registry.refresh();
  // Registered after the first scan so the welcome view does not flash while it runs.
  const onAssociationsChanged = new vscode.EventEmitter<void>();
  const treeProvider = new BoardsTreeProvider(registry, undefined, associationsGetter, onAssociationsChanged.event);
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
