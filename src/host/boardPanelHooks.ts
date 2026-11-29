import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { ThemeKind } from '../bridge/protocol';
import type { LivePage } from '../debug/livePage';
import type { EnsureMode } from '../permissions/permissionService';
import type { PageVisibilitySource } from './pageVisibilitySource';

export type BridgeErrorSink = Pick<LivePage, 'recordBridgeError'>;

/** What hosts a board page: a plain tab, a file editor for one file (a text document for the text editor), or a sidebar / panel view slot. */
export type BoardHostContext =
  | { kind: 'tab'; mode?: EnsureMode }
  | { kind: 'editor'; uri: vscode.Uri; /** Present for the text editor only; the read-only binary editor has no text document. */ document?: vscode.TextDocument; mode?: EnsureMode }
  | { kind: 'view'; slot: string; mode?: EnsureMode };

export type BoardHostKind = BoardHostContext['kind'];

/** The seam between the board host (panel, HTML) and whatever talks to the board (the bridge). */
export interface BoardPanelHooks {
  /** Extra <head> markup, placed after CSP + base + theme style and before the bootstrap script. May be async (the language packs are read from disk). */
  headFragments?(entry: BoardEntry, host: BoardHostContext): string[] | Promise<string[]>;
  /** The theme kind at build time, for the parse-time `--p-*` style (default `dark`). */
  themeKind?(): ThemeKind;
  /** Awaited before every page build (open, restore, reload, editor resolve); may prompt. Default mode is `ask`. */
  beforeLoad?(entry: BoardEntry, host: BoardHostContext): Promise<void>;
  /** Called once per live page (panel, editor or view); the disposable is disposed with the panel. */
  attach?(
    panel: { readonly webview: vscode.Webview; readonly visibility?: PageVisibilitySource },
    entry: BoardEntry,
    host: BoardHostContext,
    /** The page's debug record, when the host registers pages: where bridge errors are noted. */
    page?: BridgeErrorSink,
  ): vscode.Disposable;
}
