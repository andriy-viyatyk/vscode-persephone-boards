import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';

/** What a board panel hosts: a plain board tab, or a file editor for one text document. */
export type BoardHostContext =
  | { kind: 'tab' }
  | { kind: 'editor'; document: vscode.TextDocument };

/** The seam between the board host (panel, HTML) and whatever talks to the board (the bridge). */
export interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base and before the bootstrap script. */
  headFragments?(entry: BoardEntry, host: BoardHostContext): string[];
  /** Called once per live panel (open or restore); the disposable is disposed with the panel. */
  attach?(panel: vscode.WebviewPanel, entry: BoardEntry, host: BoardHostContext): vscode.Disposable;
}
