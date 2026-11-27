import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';

/** The seam between the board host (panel, HTML) and whatever talks to the board (the bridge). */
export interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base and before the bootstrap script. */
  headFragments?(entry: BoardEntry): string[];
  /** Called once per live panel (open or restore); the disposable is disposed with the panel. */
  attach?(panel: vscode.WebviewPanel, entry: BoardEntry): vscode.Disposable;
}
