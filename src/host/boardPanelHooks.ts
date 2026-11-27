import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { EnsureMode } from '../permissions/permissionService';

/** What a board panel hosts: a plain board tab, or a file editor for one text document. */
export type BoardHostContext =
  | { kind: 'tab'; mode?: EnsureMode }
  | { kind: 'editor'; document: vscode.TextDocument; mode?: EnsureMode };

/** The seam between the board host (panel, HTML) and whatever talks to the board (the bridge). */
export interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base and before the bootstrap script. */
  headFragments?(entry: BoardEntry, host: BoardHostContext): string[];
  /** Awaited before every page build (open, restore, reload, editor resolve); may prompt. Default mode is `ask`. */
  beforeLoad?(entry: BoardEntry, host: BoardHostContext): Promise<void>;
  /** Called once per live panel (open or restore); the disposable is disposed with the panel. */
  attach?(panel: vscode.WebviewPanel, entry: BoardEntry, host: BoardHostContext): vscode.Disposable;
}
