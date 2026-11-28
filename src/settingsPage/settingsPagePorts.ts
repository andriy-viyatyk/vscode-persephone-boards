// One job: the real VS Code side of the settings page: the webview panel with the nonce-CSP shell,
// the modal confirmation and the manifest opener.
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { boardIconFor } from '../host/boardLoader';
import { newNonce } from '../pageShell/pageShell';
import { buildSettingsPageHtml } from './pageHtml';
import type { PageHandle, SettingsPagePorts } from './settingsPageController';

export const SETTINGS_VIEW_TYPE = 'persephoneBoards.settings';

function createPanel(extensionUri: vscode.Uri, options: { title: string; entry: BoardEntry; beside: boolean }): PageHandle {
  const scriptRoot = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  const panel = vscode.window.createWebviewPanel(
    SETTINGS_VIEW_TYPE,
    options.title,
    options.beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
    // Cheap page: the script re-posts `ready` on every (re)show, so nothing is retained.
    { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [scriptRoot] },
  );
  panel.iconPath = boardIconFor(options.entry, extensionUri);
  panel.webview.html = buildSettingsPageHtml({
    cspSource: panel.webview.cspSource,
    nonce: newNonce(),
    scriptSrc: panel.webview.asWebviewUri(vscode.Uri.joinPath(scriptRoot, 'settingsPage.js')).toString(),
  });
  return {
    setTitle: (title) => {
      panel.title = title;
    },
    reveal: () => panel.reveal(undefined, false),
    post: (message) => panel.webview.postMessage(message),
    onMessage: panel.webview.onDidReceiveMessage,
    onDispose: panel.onDidDispose,
    dispose: () => panel.dispose(),
  };
}

export function createVsCodeSettingsPagePorts(extensionUri: vscode.Uri): SettingsPagePorts {
  return {
    createPanel: (options) => createPanel(extensionUri, options),
    executeCommand: (command, ...args) => vscode.commands.executeCommand(command, ...args),
    confirmResetAll: async (entry) => {
      const reset = 'Reset All';
      const answer = await vscode.window.showWarningMessage(
        `Reset all settings of "${entry.name.slice(0, 80)}"?`,
        { modal: true, detail: 'Every setting returns to its default.' },
        reset,
      );
      return answer === reset;
    },
    openManifest: async (entry) => {
      await vscode.window.showTextDocument(vscode.Uri.joinPath(entry.folder, 'board-manifest.json'));
    },
    pickFolder: async (entry) => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        defaultUri: entry.folder,
        title: 'Select a folder',
      });
      const uri = picked?.[0];
      return uri?.scheme === 'file' ? uri.fsPath : undefined;
    },
    isTrusted: () => vscode.workspace.isTrusted,
  };
}
