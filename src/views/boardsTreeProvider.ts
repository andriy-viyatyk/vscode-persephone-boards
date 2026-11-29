import * as os from 'node:os';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardOrigin } from '../boardInstall/boardOrigin';
import { OPEN_BOARD_COMMAND } from '../host/openBoardCommand';
import type { BoardBusyState } from '../host/boardBusyState';
import { boardRowUri } from './boardDecoration';
import {
  buildBoardTree,
  escapeMarkdown,
  type BoardTooltip,
  type BoardTreeIcon,
  type BoardTreeNode,
  type PathShorteningOptions,
} from './boardTreeModel';

/** What the tree needs to show permissions: tooltip lines and a refresh trigger. */
export interface PermissionInfo {
  describe(entry: BoardEntry): readonly string[];
  onDidChange: vscode.Event<unknown>;
}

/** Where a board comes from per list (menu context), and a refresh trigger for setting changes the registry does not see. */
export interface OriginInfo {
  origin(entry: BoardEntry): BoardOrigin;
  onDidChange: vscode.Event<unknown>;
}

/** The narrow registry surface the view needs. */
export interface BoardListSource {
  list(): readonly BoardEntry[];
  onDidChange: vscode.Event<void>;
}

function toIcon(icon: BoardTreeIcon): vscode.TreeItem['iconPath'] {
  return icon.kind === 'file'
    ? icon.uri
    : new vscode.ThemeIcon(icon.id, icon.color ? new vscode.ThemeColor(icon.color) : undefined);
}

function toTooltip(tooltip: BoardTooltip): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.supportHtml = false;
  markdown.appendMarkdown(`**${escapeMarkdown(tooltip.name)}**\n\n`);
  if (tooltip.description) {
    markdown.appendMarkdown(`${escapeMarkdown(tooltip.description)}\n\n`);
  }
  if (tooltip.note) {
    markdown.appendMarkdown(`${escapeMarkdown(tooltip.note)}\n\n`);
  }
  if (tooltip.error) {
    markdown.appendMarkdown(`Error: ${escapeMarkdown(tooltip.error)}\n\n`);
  }
  if (tooltip.defaultFor && tooltip.defaultFor.length > 0) {
    markdown.appendMarkdown(`Default editor for: ${tooltip.defaultFor.map(escapeMarkdown).join(', ')}\n\n`);
  }
  if (tooltip.permissions && tooltip.permissions.length > 0) {
    markdown.appendMarkdown(`${tooltip.permissions.map((line) => escapeMarkdown(line)).join('  \n')}\n\n`);
  }
  if (tooltip.busy) {
    markdown.appendMarkdown('Busy: its running processes are kept when the board reloads.\n\n');
  }
  markdown.appendMarkdown(`${escapeMarkdown(tooltip.folder)}\n\n`);
  if (tooltip.issues.length > 0) {
    markdown.appendMarkdown(`${tooltip.issues.map((issue) => `- ${escapeMarkdown(issue)}`).join('\n')}\n`);
  }
  return markdown;
}

/** One job: map the board model to TreeItems and refresh when the registry changes. */
export class BoardsTreeProvider implements vscode.TreeDataProvider<BoardTreeNode>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<void>();
  private readonly subscription: vscode.Disposable;

  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly registry: BoardListSource,
    private readonly pathOptions: () => PathShorteningOptions = () => ({
      home: os.homedir(),
      workspaceRoots: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
    }),
    private readonly defaultMasks: () => ReadonlyMap<string, string[]> = () => new Map(),
    onAssociationsChanged: vscode.Event<void> = () => ({ dispose: () => undefined }),
    private readonly permissionInfo: PermissionInfo = { describe: () => [], onDidChange: () => ({ dispose: () => undefined }) },
    private readonly originInfo?: OriginInfo,
    private readonly busyState?: Pick<BoardBusyState, 'isBusy' | 'onDidChange'>,
  ) {
    this.subscription = vscode.Disposable.from(
      registry.onDidChange(() => this.emitter.fire()),
      onAssociationsChanged(() => this.emitter.fire()),
      permissionInfo.onDidChange(() => this.emitter.fire()),
      originInfo?.onDidChange(() => this.emitter.fire()) ?? { dispose: () => undefined },
      busyState?.onDidChange(() => this.emitter.fire()) ?? { dispose: () => undefined },
    );
  }

  getChildren(element?: BoardTreeNode): BoardTreeNode[] {
    const origin = this.originInfo;
    const branches = buildBoardTree(this.registry.list(), this.pathOptions(), this.defaultMasks(), (entry) => this.permissionInfo.describe(entry), origin ? (entry) => origin.origin(entry) : undefined, (entry) => this.busyState?.isBusy(entry.key) === true);
    if (!element) {
      return branches.map((branch) => branch.group);
    }
    if (element.kind === 'group') {
      return branches.find((branch) => branch.group.id === element.id)?.sections.map((entry) => entry.section) ?? [];
    }
    if (element.kind === 'section') {
      return (
        branches
          .find((branch) => branch.group.source === element.source)
          ?.sections.find((entry) => entry.section.id === element.id)?.children ?? []
      );
    }
    return [];
  }

  getTreeItem(node: BoardTreeNode): vscode.TreeItem {
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = node.id;
      item.description = node.description;
      item.contextValue = node.contextValue;
      return item;
    }
    if (node.kind === 'section') {
      // Editors open through their files, so their section starts collapsed; VS Code remembers the user's choice by id.
      const state = node.section === 'editors' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded;
      const item = new vscode.TreeItem(node.label, state);
      item.id = node.id;
      item.description = node.description;
      item.contextValue = node.contextValue;
      item.tooltip = node.section === 'editors' ? 'Boards that declare fileMasks: they open matching files' : 'Boards you open from this panel';
      // A string tooltip would otherwise become the row's accessible name.
      item.accessibilityInformation = { label: `${node.label}, ${node.description}` };
      return item;
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.id = node.id;
    item.description = node.description;
    item.iconPath = toIcon(node.icon);
    item.tooltip = toTooltip(node.tooltip);
    item.contextValue = node.contextValue;
    if (node.busy || node.defaultEditor) {
      // Picked up by BoardDecorationProvider: a "D" badge for a default editor, a blue colour while busy.
      item.resourceUri = boardRowUri(node.key, node.defaultEditor === true);
    }
    if (node.state === 'ok') {
      item.command = { command: OPEN_BOARD_COMMAND, title: 'Open Board', arguments: [node.key] };
    }
    return item;
  }

  dispose(): void {
    this.subscription.dispose();
    this.emitter.dispose();
  }
}
