// One job: `CommandsPort` over `vscode.commands`, contributed command titles from extension manifests
// and the default keybindings file (an undocumented workbench URI; any failure gives no keys).
import * as vscode from 'vscode';
import type { CommandsPort, ContributedCommand, KeyBinding } from '../nodes/commandsNode';
import type { ReviveFactory } from '../reviveArgs';

const KEYBINDINGS_URI = 'vscode://defaultsettings/keybindings.json';

export const vscodeReviveFactory: ReviveFactory = {
  uri: (value) => vscode.Uri.parse(value),
  file: (path) => vscode.Uri.file(path),
  position: (line, character) => new vscode.Position(line, character),
  range: (a, b, c, d) => new vscode.Range(a, b, c, d),
};

function text(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'object' && value !== null && typeof (value as { value?: unknown }).value === 'string') {
    return (value as { value: string }).value;
  }
  return undefined;
}

export function parseKeybindings(source: string): Map<string, KeyBinding[]> {
  const json = source
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('//'))
    .join('\n');
  const entries = JSON.parse(json) as { key?: unknown; command?: unknown; when?: unknown }[];
  const byCommand = new Map<string, KeyBinding[]>();
  for (const entry of entries) {
    if (typeof entry.key !== 'string' || typeof entry.command !== 'string') {
      continue;
    }
    const binding: KeyBinding = typeof entry.when === 'string' ? { key: entry.key, when: entry.when } : { key: entry.key };
    const list = byCommand.get(entry.command);
    if (list) {
      list.push(binding);
    } else {
      byCommand.set(entry.command, [binding]);
    }
  }
  return byCommand;
}

export function createVsCodeCommandsPort(): CommandsPort {
  return {
    reviveFactory: vscodeReviveFactory,
    getCommands: async (filterInternal) => [...(await vscode.commands.getCommands(filterInternal))],
    execute: async (id, args) => vscode.commands.executeCommand(id, ...args),
    contributed: () => {
      const map = new Map<string, ContributedCommand>();
      for (const extension of vscode.extensions.all) {
        const commands = (extension.packageJSON as { contributes?: { commands?: unknown } } | undefined)?.contributes?.commands;
        if (!Array.isArray(commands)) {
          continue;
        }
        for (const entry of commands as { command?: unknown; title?: unknown; category?: unknown }[]) {
          if (typeof entry?.command !== 'string') {
            continue;
          }
          const info: ContributedCommand = { extension: extension.id };
          const title = text(entry.title);
          const category = text(entry.category);
          if (title !== undefined) {
            info.title = title;
          }
          if (category !== undefined) {
            info.category = category;
          }
          map.set(entry.command, info);
        }
      }
      return map;
    },
    defaultKeybindings: async () => {
      try {
        const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(KEYBINDINGS_URI));
        return parseKeybindings(Buffer.from(bytes).toString('utf8'));
      } catch {
        return new Map();
      }
    },
  };
}
