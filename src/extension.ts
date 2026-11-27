import * as vscode from 'vscode';
import { BoardRegistry } from './board/boardRegistry';
import { createVsCodeEnvironment } from './board/boardSources';
import { BoardBridge } from './bridge/boardBridge';
import { BoardStateStore } from './bridge/boardStateStore';
import { buildBootMeta, themeKindName } from './bridge/bootContext';
import { BRIDGE_METHODS, type BridgeServices } from './bridge/bridgeMethods';
import { BoardHost } from './host/boardHost';
import { registerOpenBoardCommand } from './host/openBoardCommand';
import { BoardsTreeProvider } from './views/boardsTreeProvider';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel('Persephone Boards', { log: true });
  const environment = createVsCodeEnvironment(context.globalStorageUri);
  const registry = new BoardRegistry(environment, log);
  const services: BridgeServices = {
    state: new BoardStateStore(context.globalState),
    themeKind: () => themeKindName(vscode.window.activeColorTheme.kind),
  };
  const host = new BoardHost(registry, context.extensionUri, log, {
    headFragments: () => [buildBootMeta({ themeKind: services.themeKind() })],
    attach: (panel, entry) => new BoardBridge(panel.webview, entry, BRIDGE_METHODS, services, log),
  });
  context.subscriptions.push(
    log,
    environment,
    registry,
    host,
    registerOpenBoardCommand(host, registry),
    vscode.commands.registerCommand('persephoneBoards.refresh', async () => {
      await registry.refresh();
      log.info(`persephoneBoards.refresh: ${registry.list().length} board(s)`);
    }),
  );
  log.info('Persephone Boards activated');
  await registry.refresh();
  // Registered after the first scan so the welcome view does not flash while it runs.
  const treeProvider = new BoardsTreeProvider(registry);
  context.subscriptions.push(
    treeProvider,
    vscode.window.createTreeView('persephoneBoards.boards', { treeDataProvider: treeProvider, showCollapseAll: false }),
  );
}

export function deactivate(): void {}
