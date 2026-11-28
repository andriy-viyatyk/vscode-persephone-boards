// One job: the real VS Code side of the extension Settings page: the webview panel with the nonce-CSP shell, the three
// settings it edits, the folder picker and the setup actions.
import * as fs from 'fs';
import * as os from 'os';
import * as vscode from 'vscode';
import { BOARD_FOLDERS_SETTING, CONFIG_SECTION } from '../board/boardSources';
import { bridgeInstallPath } from '../mcp/bridgeInstaller';
import { MCP_ENABLED_SETTING } from '../mcp/mcpServerController';
import { readClaudeCodeRegistration } from '../mcp/setup/claudeRegistration';
import { createVsCodeSetupPorts } from '../mcp/setup/setupMcpCommand';
import { performSetupChoice, prepareSetup } from '../mcp/setup/setupMcpFlow';
import { newNonce } from '../pageShell/pageShell';
import { buildExtensionSettingsHtml } from './pageHtml';
import type { ExtensionSettingsPage, ExtensionSettingsPorts } from './extensionSettingsController';

export const EXTENSION_SETTINGS_VIEW_TYPE = 'persephoneBoards.extensionSettings';
export const EXTENSION_SETTINGS_TITLE = 'Persephone Boards Settings';

const WATCHED_SETTINGS = [MCP_ENABLED_SETTING, `${CONFIG_SECTION}.${BOARD_FOLDERS_SETTING}`, `${CONFIG_SECTION}.editorAssociations`, 'workbench.editorAssociations'];

function createPanel(extensionUri: vscode.Uri): ExtensionSettingsPage {
  const scriptRoot = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  const panel = vscode.window.createWebviewPanel(
    EXTENSION_SETTINGS_VIEW_TYPE,
    EXTENSION_SETTINGS_TITLE,
    vscode.ViewColumn.Active,
    // Cheap page: the script re-posts `ready` on every (re)show, so nothing is retained.
    { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: [scriptRoot] },
  );
  panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'board.svg');
  panel.webview.html = buildExtensionSettingsHtml({
    cspSource: panel.webview.cspSource,
    nonce: newNonce(),
    scriptSrc: panel.webview.asWebviewUri(vscode.Uri.joinPath(scriptRoot, 'extensionSettingsPage.js')).toString(),
  });
  return {
    reveal: () => panel.reveal(undefined, false),
    post: (message) => panel.webview.postMessage(message),
    onMessage: panel.webview.onDidReceiveMessage,
    onDispose: panel.onDidDispose,
    dispose: () => panel.dispose(),
  };
}

export interface ExtensionSettingsPortsDeps {
  extensionUri: vscode.Uri;
  extensionPath: string;
  /** `context.extension.id` (publisher.name), built by VS Code. */
  extensionId: string;
  log: (message: string) => void;
}

export function createVsCodeExtensionSettingsPorts(deps: ExtensionSettingsPortsDeps): ExtensionSettingsPorts {
  const setupPorts = createVsCodeSetupPorts({ extensionPath: deps.extensionPath, log: deps.log });
  const boardFolders = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(CONFIG_SECTION);
  return {
    createPanel: () => createPanel(deps.extensionUri),
    isMcpEnabled: () => vscode.workspace.getConfiguration().get<boolean>(MCP_ENABLED_SETTING, false) === true,
    setMcpEnabled: async (enabled) => {
      await vscode.workspace.getConfiguration().update(MCP_ENABLED_SETTING, enabled, vscode.ConfigurationTarget.Global);
    },
    readBoardFolders: () => {
      const value = boardFolders().get<unknown>(BOARD_FOLDERS_SETTING, []);
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    },
    writeBoardFolders: async (value) => {
      await boardFolders().update(BOARD_FOLDERS_SETTING, value, vscode.ConfigurationTarget.Global);
    },
    pickFolder: async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        title: 'Select a board folder',
      });
      const uri = picked?.[0];
      return uri?.scheme === 'file' ? uri.fsPath : undefined;
    },
    homeDir: () => os.homedir(),
    remoteName: () => vscode.env.remoteName,
    bridge: async () => {
      const bridgePath = bridgeInstallPath();
      const installed = await fs.promises.access(bridgePath).then(
        () => true,
        () => false,
      );
      return { path: bridgePath, installed };
    },
    readClaude: () => readClaudeCodeRegistration(),
    runSetup: async (id) => {
      // Only "Set up for Claude Code" turns the server on (as the command does); copying a config must not.
      const prepared = await prepareSetup(setupPorts, { enable: id === 'claudeTerminal' });
      if (!prepared) {
        return false;
      }
      await performSetupChoice(setupPorts, prepared, id);
      return true;
    },
    openVsCodeSettings: () => vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${deps.extensionId}`),
    onDidChangeSettings: (listener) =>
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (WATCHED_SETTINGS.some((setting) => event.affectsConfiguration(setting))) {
          listener();
        }
      }),
    schedule: (callback, delayMs) => {
      const handle = setTimeout(callback, delayMs);
      return { dispose: () => clearTimeout(handle) };
    },
  };
}
