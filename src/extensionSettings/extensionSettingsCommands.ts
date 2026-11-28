// One job: register the command that opens the extension Settings page (gear in the Boards view, command palette).
import * as vscode from 'vscode';
import type { ExtensionSettingsController } from './extensionSettingsController';

export const OPEN_EXTENSION_SETTINGS_COMMAND = 'persephoneBoards.openExtensionSettings';

export function registerExtensionSettingsCommands(controller: ExtensionSettingsController): vscode.Disposable {
  return vscode.commands.registerCommand(OPEN_EXTENSION_SETTINGS_COMMAND, () => controller.open());
}
