import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { LivePage } from '../debug/livePage';
import type { EnsureMode } from '../permissions/permissionService';

export type BridgeErrorSink = Pick<LivePage, 'recordBridgeError'>;

/** What hosts a board page: a plain tab, a file editor for one text document, or a sidebar / panel view slot. */
export type BoardHostContext =
  | { kind: 'tab'; mode?: EnsureMode }
  | { kind: 'editor'; document: vscode.TextDocument; mode?: EnsureMode }
  | { kind: 'view'; slot: string; mode?: EnsureMode };

export type BoardHostKind = BoardHostContext['kind'];

/** The seam between the board host (panel, HTML) and whatever talks to the board (the bridge). */
export interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base and before the bootstrap script. */
  headFragments?(entry: BoardEntry, host: BoardHostContext): string[];
  /** The granted network mode, for the page CSP (default none). Read per page build, from the same grant as the boot features. */
  networkAccess?(entry: BoardEntry, host: BoardHostContext): false | 'internet' | 'full';
  /** Awaited before every page build (open, restore, reload, editor resolve); may prompt. Default mode is `ask`. */
  beforeLoad?(entry: BoardEntry, host: BoardHostContext): Promise<void>;
  /** Called once per live page (panel, editor or view); the disposable is disposed with the panel. */
  attach?(
    panel: { readonly webview: vscode.Webview },
    entry: BoardEntry,
    host: BoardHostContext,
    /** The page's debug record, when the host registers pages: where bridge errors are noted. */
    page?: BridgeErrorSink,
  ): vscode.Disposable;
}
