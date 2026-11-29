// One job: `TabsPort` over `window.tabGroups` and the layout, split and focus commands, with the
// `instanceof` mapping of `Tab.input` to plain tab records.
import * as vscode from 'vscode';
import { isCaseInsensitive } from '../../fs/boardPaths';
import { isBoardEditorViewType } from '../../board/boardEditorViewType';
import type { EditorGroupLayout } from '../editorLayout';
import { layoutLeafCount } from '../editorLayout';
import type { ResourceId } from '../targetInput';
import type { GroupRecord, SplitDirection, TabKind, TabRecord, TabsPort } from '../nodes/tabsNode';
import { resourceIdOf, workspacePathOf } from './targetResolver';

/** The one table of built-in command ids this port runs (checked by `editorCommandIds.integration.test.ts`). */
export const SPLIT_COMMANDS: Record<SplitDirection, string> = {
  right: 'workbench.action.splitEditorRight',
  down: 'workbench.action.splitEditorDown',
  left: 'workbench.action.splitEditorLeft',
  up: 'workbench.action.splitEditorUp',
};
const FOCUS_ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];

function located(uri: vscode.Uri): { path?: string; uri?: string } {
  const path = workspacePathOf(uri);
  return path !== undefined ? { path } : { uri: uri.toString() };
}

function describeInput(input: unknown): { kind: TabKind; extra: Partial<TabRecord>; resources: ResourceId[] } {
  if (input instanceof vscode.TabInputText) {
    return { kind: 'text', extra: located(input.uri), resources: [resourceIdOf(input.uri)] };
  }
  if (input instanceof vscode.TabInputTextDiff) {
    return {
      kind: 'diff',
      extra: { original: input.original.toString(), modified: input.modified.toString(), ...located(input.modified) },
      resources: [resourceIdOf(input.original), resourceIdOf(input.modified)],
    };
  }
  if (input instanceof vscode.TabInputCustom) {
    const extra: Partial<TabRecord> = { ...located(input.uri), viewType: input.viewType };
    if (isBoardEditorViewType(input.viewType)) {
      extra.board = true;
    }
    return { kind: 'custom', extra, resources: [resourceIdOf(input.uri)] };
  }
  if (input instanceof vscode.TabInputWebview) {
    return { kind: 'webview', extra: { viewType: input.viewType }, resources: [] };
  }
  if (input instanceof vscode.TabInputNotebook) {
    return { kind: 'notebook', extra: { ...located(input.uri), notebookType: input.notebookType }, resources: [resourceIdOf(input.uri)] };
  }
  if (input instanceof vscode.TabInputNotebookDiff) {
    return {
      kind: 'notebookDiff',
      extra: { original: input.original.toString(), modified: input.modified.toString(), notebookType: input.notebookType, ...located(input.modified) },
      resources: [resourceIdOf(input.original), resourceIdOf(input.modified)],
    };
  }
  if (input instanceof vscode.TabInputTerminal) {
    return { kind: 'terminal', extra: {}, resources: [] };
  }
  return { kind: 'other', extra: {}, resources: [] };
}

function recordOf(tab: vscode.Tab, group: vscode.TabGroup, index: number): TabRecord {
  const { kind, extra, resources } = describeInput(tab.input);
  return {
    group: group.viewColumn,
    index,
    label: tab.label,
    kind,
    ...extra,
    active: tab.isActive,
    dirty: tab.isDirty,
    pinned: tab.isPinned,
    preview: tab.isPreview,
    resources,
  };
}

export function readTabRecords(): TabRecord[] {
  const records: TabRecord[] = [];
  for (const group of vscode.window.tabGroups.all) {
    group.tabs.forEach((tab, index) => records.push(recordOf(tab, group, index)));
  }
  return records;
}

export function readGroupRecords(): GroupRecord[] {
  return vscode.window.tabGroups.all.map((group) => {
    const record: GroupRecord = { group: group.viewColumn, active: group.isActive, tabCount: group.tabs.length };
    if (group.activeTab) {
      record.activeTab = group.activeTab.label;
    }
    return record;
  });
}

/** The visible (active-in-its-group) tab showing one of `uris`; the active group is preferred. */
export function findShownTab(uris: readonly string[]): TabRecord | undefined {
  const fold = (value: string) => (isCaseInsensitive(process.platform) ? value.toLowerCase() : value);
  const wanted = uris.map(fold);
  const groups = [...vscode.window.tabGroups.all].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  for (const group of groups) {
    const tab = group.activeTab;
    if (!tab) {
      continue;
    }
    const record = recordOf(tab, group, group.tabs.indexOf(tab));
    if (record.resources.some((resource) => wanted.includes(fold(resource.uri)))) {
      return record;
    }
  }
  return undefined;
}

/** Polls until `ready()`; tab groups can lag behind an awaited command. Bounded (500 ms). */
export async function settle(ready: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (ready()) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return ready();
}

export function createVsCodeTabsPort(): TabsPort {
  return {
    groups: readGroupRecords,
    tabs: readTabRecords,
    getLayout: async () => vscode.commands.executeCommand('vscode.getEditorLayout'),
    focus: async (group) => {
      await vscode.commands.executeCommand(`workbench.action.focus${FOCUS_ORDINALS[group - 1]}EditorGroup`);
    },
    split: async (direction) => {
      const before = vscode.window.tabGroups.all.length;
      await vscode.commands.executeCommand(SPLIT_COMMANDS[direction]);
      await settle(() => vscode.window.tabGroups.all.length > before);
    },
    setLayout: async (layout: EditorGroupLayout) => {
      await vscode.commands.executeCommand('vscode.setEditorLayout', layout);
      await settle(() => vscode.window.tabGroups.all.length === layoutLeafCount(layout.groups));
    },
    closeTabs: async (wanted) => {
      const tabs: vscode.Tab[] = [];
      for (const { group, index } of wanted) {
        const tab = vscode.window.tabGroups.all.find((candidate) => candidate.viewColumn === group)?.tabs[index];
        if (tab) {
          tabs.push(tab);
        }
      }
      if (tabs.length === 0) {
        throw new Error('The tabs are gone (the layout changed). Run tabs.list() again.');
      }
      return vscode.window.tabGroups.close(tabs);
    },
    closeGroup: async (group) => {
      const target = vscode.window.tabGroups.all.find((candidate) => candidate.viewColumn === group);
      if (!target) {
        throw new Error(`No editor group ${group} (the layout changed). Run tabs.groups again.`);
      }
      return vscode.window.tabGroups.close(target);
    },
  };
}
