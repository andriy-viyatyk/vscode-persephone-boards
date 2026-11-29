// One job: register `persephoneBoards.setupMcp` and bind the setup flow's ports to VS Code.
import { execFile } from 'child_process';
import * as vscode from 'vscode';
import { bridgeInstallPath, bridgeSourcePath, installBridge } from '../bridgeInstaller';
import { MCP_ENABLED_SETTING } from '../mcpServerController';
import { detectRuntime } from './runtimeDetection';
import { runSetupMcp, SETUP_TITLE, type SetupPorts } from './setupMcpFlow';

export const SETUP_MCP_COMMAND = 'persephoneBoards.setupMcp';

export interface SetupPortsDeps {
  extensionPath: string;
  log: (message: string) => void;
}

export function createVsCodeSetupPorts(deps: SetupPortsDeps): SetupPorts {
  return {
    remoteName: () => vscode.env.remoteName,
    isEnabled: () => vscode.workspace.getConfiguration().get<boolean>(MCP_ENABLED_SETTING, false) === true,
    enable: () => Promise.resolve(vscode.workspace.getConfiguration().update(MCP_ENABLED_SETTING, true, vscode.ConfigurationTarget.Global)),
    installBridge: () => installBridge({ sourcePath: bridgeSourcePath(deps.extensionPath), targetPath: bridgeInstallPath(), log: deps.log }),
    detectRuntime: () =>
      detectRuntime({
        execPath: process.execPath,
        run: (file, args) =>
          new Promise((resolve, reject) => {
            execFile(file, args, { timeout: 5000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve({ stdout })));
          }),
      }),
    pick: async (items) => {
      const picked = await vscode.window.showQuickPick(
        items.map((item) => ({ ...item })),
        { title: SETUP_TITLE, placeHolder: 'How do you want to connect your agent? Connected agents run commands, terminals and settings changes here without asking each time.', matchOnDetail: true },
      );
      return picked ? items.find((item) => item.id === picked.id) : undefined;
    },
    runInTerminal: (command) => {
      const terminal = vscode.window.createTerminal({ name: 'Persephone MCP setup' });
      terminal.show();
      terminal.sendText(command);
    },
    copy: (text) => Promise.resolve(vscode.env.clipboard.writeText(text)),
    info: (message) => void vscode.window.showInformationMessage(message),
    warn: (message) => void vscode.window.showWarningMessage(message),
    error: (message) => void vscode.window.showErrorMessage(message),
  };
}

export function registerSetupMcpCommand(deps: SetupPortsDeps): vscode.Disposable {
  const ports = createVsCodeSetupPorts(deps);
  return vscode.commands.registerCommand(SETUP_MCP_COMMAND, () => runSetupMcp(ports));
}
