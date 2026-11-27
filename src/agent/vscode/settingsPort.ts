// One job: `SettingsPort` over `workspace.getConfiguration`, the catalog loader and the workspace state.
import * as vscode from 'vscode';
import type { InspectResult, SettingsPort } from '../nodes/settingsNode';
import { loadSettingsCatalog } from './settingsCatalog';

function configurationFor(language?: string): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration(undefined, language ? { languageId: language } : undefined);
}

export function createVsCodeSettingsPort(): SettingsPort {
  return {
    loadCatalog: loadSettingsCatalog,
    inspect: (key, language) => configurationFor(language).inspect(key) as InspectResult | undefined,
    get: (key, language) => configurationFor(language).get(key),
    update: (key, value, target, language) =>
      Promise.resolve(
        configurationFor(language).update(key, value, target === 'user' ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace, language !== undefined),
      ),
    languages: async () => [...(await vscode.languages.getLanguages())],
    workspaceInfo: () => ({
      folders: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
      workspaceFile: vscode.workspace.workspaceFile?.fsPath,
      trusted: vscode.workspace.isTrusted,
    }),
  };
}
