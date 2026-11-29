// One job: a file opened through one of our `workbench.editorAssociations` mappings whose board is not available in this
// window falls back to VS Code's default editor (US-061). Shared by the text and the binary board editors.
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isBoardEditorViewType } from '../board/boardEditorViewType';
import type { BoardRegistry } from '../board/boardRegistry';
import { boardOpenBlocker } from '../board/boardOpenability';
import { matchesFileMask } from '../board/fileMask';
import { errorPage } from './boardHtml';
import { REOPEN_AS_TEXT_COMMAND } from './reopenAsTextCommand';

/** A second reopen of the same file inside this window is refused (loop guard). */
export const REOPEN_GUARD_MS = 5000;

export interface DefaultEditorFallbackOptions {
  registry: Pick<BoardRegistry, 'list'>;
  log: { warn(message: string): void };
  /** Effective `workbench.editorAssociations` (lower-cased mask -> editor id): tells "opened by default" from an explicit Open With. */
  workbenchAssociations?: () => Readonly<Record<string, string>>;
  /** Reopens the file in the default editor and closes this board tab; defaults to the `persephoneBoards.reopenAsText` command. */
  reopenAsText?: (uri: vscode.Uri) => Thenable<unknown>;
  /** A non-modal information message; defaults to `showInformationMessage`. */
  notify?: (message: string) => void;
  now?: () => number;
}

export class DefaultEditorFallback {
  private readonly reopened = new Map<string, number>();
  /** Masks whose "opened as text" notice was shown in this window: once each, not on every file. */
  private readonly notifiedMasks = new Set<string>();

  constructor(private readonly options: DefaultEditorFallbackOptions) {}

  /**
   * When the file was opened by default and the guard allows it, starts the reopen and returns true; the caller then shows
   * nothing. `showNoBoard` runs if the reopen fails.
   */
  tryFallBack(uri: vscode.Uri, panel: vscode.WebviewPanel, showNoBoard: () => void): boolean {
    const fileName = path.posix.basename(uri.path);
    const mask = this.openedByDefault(fileName);
    if (mask === undefined || !this.claimReopen(uri)) {
      return false;
    }
    this.fallBack(uri, panel, fileName, mask, showNoBoard);
    return true;
  }

  /** The mask of the effective `workbench.editorAssociations` entry that names one of our editors and matches the file. */
  private openedByDefault(fileName: string): string | undefined {
    const found = Object.entries(this.options.workbenchAssociations?.() ?? {}).find(
      ([mask, editorId]) => isBoardEditorViewType(editorId) && matchesFileMask(fileName, mask.toLowerCase()),
    );
    return found?.[0].toLowerCase();
  }

  /** True once per file inside the guard window. */
  private claimReopen(uri: vscode.Uri): boolean {
    const now = (this.options.now ?? Date.now)();
    const key = uri.toString();
    const last = this.reopened.get(key);
    if (last !== undefined && now - last < REOPEN_GUARD_MS) {
      return false;
    }
    this.reopened.set(key, now);
    return true;
  }

  private fallBack(uri: vscode.Uri, panel: vscode.WebviewPanel, fileName: string, mask: string, showNoBoard: () => void): void {
    panel.webview.html = '<!doctype html><html><body></body></html>';
    const blockers = this.options.registry
      .list()
      .filter((candidate) => candidate.manifest?.manifest.fileMasks.some((fileMask) => matchesFileMask(fileName, fileMask)))
      .flatMap((candidate) => {
        const blocker = boardOpenBlocker(candidate);
        return blocker === undefined ? [] : [`${candidate.name}: ${blocker}`];
      });
    const message = `No board is available for ${fileName} in this window; opened as text.${blockers.length > 0 ? ` ${blockers.join('; ')}.` : ''}`;
    const reopen = this.options.reopenAsText ?? ((target: vscode.Uri) => vscode.commands.executeCommand(REOPEN_AS_TEXT_COMMAND, target.toString()));
    // The panel must be returned to VS Code before its tab is replaced.
    setTimeout(() => {
      Promise.resolve(reopen(uri)).then(
        () => {
          if (!this.notifiedMasks.has(mask)) {
            this.notifiedMasks.add(mask);
            (this.options.notify ?? ((text: string) => void vscode.window.showInformationMessage(text)))(message);
          }
        },
        (error: unknown) => {
          this.options.log.warn(`reopen as text failed for ${fileName}: ${error instanceof Error ? error.message : String(error)}`);
          try {
            showNoBoard();
          } catch {
            // The panel is already gone.
          }
        },
      );
    }, 0);
  }
}

/** The "No board for this file" page with the Reopen-as-text link. */
export function showNoBoardPage(uri: vscode.Uri, panel: vscode.WebviewPanel, fileName: string): void {
  panel.webview.options = { enableCommandUris: [REOPEN_AS_TEXT_COMMAND] };
  const args = encodeURIComponent(JSON.stringify([uri.toString()]));
  panel.webview.html = errorPage('No board for this file', `No board is available for ${fileName}.`, [
    { label: 'Reopen as text', href: `command:${REOPEN_AS_TEXT_COMMAND}?${args}` },
  ]);
}
