// One job: the `vscode` side of the automatic default-editor pass: the setting, the workspace key, the disk check and
// the triggers (registry changes, trust grant, the setting).
import * as vscode from 'vscode';
import type { BoardRegistry } from '../board/boardRegistry';
import type { AutoDefaultEditorDeps, Trigger } from './autoDefaultEditor';

export const AUTO_DEFAULT_SETTING = 'persephoneBoards.autoDefaultEditor';

export function createVsCodeAutoDefaultPorts(
  registry: Pick<BoardRegistry, 'onDidChange'>,
  trust: { onDidGrantTrust: vscode.Event<void> },
): Pick<AutoDefaultEditorDeps, 'enabled' | 'workspaceKey' | 'exists' | 'triggers'> {
  const settingChanged: Trigger = (listener) =>
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(AUTO_DEFAULT_SETTING)) {
        listener();
      }
    });
  return {
    enabled: () => vscode.workspace.getConfiguration('persephoneBoards').get<boolean>('autoDefaultEditor', true),
    workspaceKey: () => vscode.workspace.workspaceFile?.toString() ?? vscode.workspace.workspaceFolders?.[0]?.uri.toString(),
    exists: async (fsPath) => {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.file(fsPath));
        return true;
      } catch {
        return false;
      }
    },
    triggers: [registry.onDidChange, trust.onDidGrantTrust, settingChanged],
  };
}
