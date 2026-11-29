import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { boardOpenBlocker } from '../board/boardOpenability';
import { matchesFileMask } from '../board/fileMask';
import { resolveBoardForFile, type EditorAssociations } from '../board/boardResolution';
import type { EnsureMode } from '../permissions/permissionService';
import type { PageRegistry } from '../debug/pageRegistry';
import type { BoardEditorChoices } from './boardEditorChoices';
import { errorPage } from './boardHtml';
import { boardWebviewOptions, loadBoardHtml, type BoardPanelContext } from './boardLoader';
import type { BoardPanelHooks } from './boardPanelHooks';
import type { LivePanelRegistry } from './livePanelRegistry';
import { fromPanel } from './pageVisibilitySource';
import { REOPEN_AS_TEXT_COMMAND } from './reopenAsTextCommand';

export const EDITOR_VIEW_TYPE = 'persephoneBoards.editor';

export type PickBoard = (candidates: readonly BoardEntry[], fileName: string) => Thenable<BoardEntry | undefined>;

export function quickPickBoard(candidates: readonly BoardEntry[], fileName: string): Thenable<BoardEntry | undefined> {
  const items = candidates.map((entry) => ({
    label: entry.name,
    description: entry.manifest?.manifest.editorName,
    detail: `${entry.source}: ${entry.folder.fsPath}`,
    entry,
  }));
  return vscode.window.showQuickPick(items, { title: `Open ${fileName} with which board?` }).then((picked) => picked?.entry);
}

export interface BoardEditorProviderOptions {
  registry: BoardRegistry;
  extensionUri: vscode.Uri;
  log: { info(message: string): void; warn(message: string): void };
  hooks?: BoardPanelHooks;
  choices: BoardEditorChoices;
  /** Mask -> board id; US-010 supplies the real reader. */
  associations?: () => EditorAssociations;
  pickBoard?: PickBoard;
  /** Live panels, so a permission change can reload the affected ones. */
  livePanels?: LivePanelRegistry;
  /** Live pages for the debug channel. */
  pages?: PageRegistry;
  /** Effective `workbench.editorAssociations` (lower-cased mask -> editor id): tells "opened by default" from an explicit Open With. */
  workbenchAssociations?: () => Readonly<Record<string, string>>;
  /** Reopens the file in the text editor and closes this board tab; defaults to the `persephoneBoards.reopenAsText` command. */
  reopenAsText?: (uri: vscode.Uri) => Thenable<unknown>;
  /** A non-modal information message; defaults to `showInformationMessage`. */
  notify?: (message: string) => void;
  now?: () => number;
}

/** A second reopen of the same file inside this window is refused (loop guard). */
export const REOPEN_GUARD_MS = 5000;

/** Hosts one board in one custom text editor tab. Panels are owned by VS Code, not tracked by `BoardHost`. */
export class BoardEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly context: BoardPanelContext;
  private readonly reopened = new Map<string, number>();
  /** Masks whose "opened as text" notice was shown in this window: once each, not on every file. */
  private readonly notifiedMasks = new Set<string>();

  constructor(private readonly options: BoardEditorProviderOptions) {
    this.context = { extensionUri: options.extensionUri, hooks: options.hooks, livePanels: options.livePanels, pages: options.pages, log: options.log };
  }

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const { registry, choices } = this.options;
    let disposed = false;
    panel.onDidDispose(() => {
      disposed = true;
    });
    if (registry.list().length === 0) {
      await registry.refresh();
    }
    const fileName = path.posix.basename(document.uri.path);
    const folder = document.uri.scheme === 'file' ? path.dirname(document.uri.fsPath) : undefined;
    const resolution = resolveBoardForFile({
      fileName,
      folder,
      isLocalFile: document.uri.scheme === 'file',
      entries: registry.list(),
      associations: this.options.associations?.() ?? {},
    });
    let entry: BoardEntry | undefined;
    if (resolution.kind === 'board') {
      entry = resolution.entry;
    } else if (resolution.kind === 'choose') {
      const key = document.uri.toString();
      const remembered = choices.get(key);
      entry = resolution.candidates.find((candidate) => candidate.id === remembered);
      if (!entry) {
        entry = await (this.options.pickBoard ?? quickPickBoard)(resolution.candidates, fileName);
        if (entry) {
          await choices.set(key, entry.id);
        }
      }
    }
    if (disposed || token.isCancellationRequested) {
      return;
    }
    if (!entry) {
      const defaultMask = resolution.kind === 'none' ? this.openedByDefault(fileName) : undefined;
      if (defaultMask !== undefined && this.claimReopen(document.uri)) {
        this.fallBackToText(document, panel, fileName, defaultMask);
        return;
      }
      this.showNoBoard(document, panel, fileName);
      return;
    }
    panel.webview.options = boardWebviewOptions(entry, this.context.extensionUri);
    const visibility = fromPanel(panel);
    const page = this.context.pages?.register({
      entry,
      kind: 'editor',
      file: document.uri,
      webview: panel.webview,
      visibility,
      reload: (mode) => loadInto(mode ?? 'ask'),
    });
    const attached = this.context.hooks?.attach?.({ webview: panel.webview, visibility }, entry, { kind: 'editor', document }, page);
    const loadInto = async (mode: EnsureMode): Promise<void> => {
      const { html, build } = await loadBoardHtml(panel.webview, entry, this.context, { kind: 'editor', document, mode });
      if (!disposed) {
        page?.noteReload(build);
        panel.webview.html = html;
      }
    };
    const registration = this.context.livePanels?.register(entry, loadInto);
    panel.onDidDispose(() => {
      registration?.dispose();
      attached?.dispose();
      page?.dispose();
    });
    // A restored editor resolves like a user open; while the window is unfocused it must not raise a modal.
    await loadInto(vscode.window.state.focused ? 'ask' : 'toast');
  }

  /** The mask of the effective `workbench.editorAssociations` entry that names this editor and matches the file. */
  private openedByDefault(fileName: string): string | undefined {
    const found = Object.entries(this.options.workbenchAssociations?.() ?? {}).find(
      ([mask, editorId]) => editorId === EDITOR_VIEW_TYPE && matchesFileMask(fileName, mask.toLowerCase()),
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

  /** A mapped file whose board is not available in this window: open it as text, outside `resolveCustomTextEditor`. */
  private fallBackToText(document: vscode.TextDocument, panel: vscode.WebviewPanel, fileName: string, mask: string): void {
    panel.webview.html = '<!doctype html><html><body></body></html>';
    const blockers = this.options.registry
      .list()
      .filter((candidate) => candidate.manifest?.manifest.fileMasks.some((mask) => matchesFileMask(fileName, mask)))
      .flatMap((candidate) => {
        const blocker = boardOpenBlocker(candidate);
        return blocker === undefined ? [] : [`${candidate.name}: ${blocker}`];
      });
    const message = `No board is available for ${fileName} in this window; opened as text.${blockers.length > 0 ? ` ${blockers.join('; ')}.` : ''}`;
    const reopen = this.options.reopenAsText ?? ((uri: vscode.Uri) => vscode.commands.executeCommand(REOPEN_AS_TEXT_COMMAND, uri.toString()));
    // The panel must be returned to VS Code before its tab is replaced.
    setTimeout(() => {
      Promise.resolve(reopen(document.uri)).then(
        () => {
          if (!this.notifiedMasks.has(mask)) {
            this.notifiedMasks.add(mask);
            (this.options.notify ?? ((text: string) => void vscode.window.showInformationMessage(text)))(message);
          }
        },
        (error: unknown) => {
          this.options.log.warn(`reopen as text failed for ${fileName}: ${error instanceof Error ? error.message : String(error)}`);
          try {
            this.showNoBoard(document, panel, fileName);
          } catch {
            // The panel is already gone.
          }
        },
      );
    }, 0);
  }

  private showNoBoard(document: vscode.TextDocument, panel: vscode.WebviewPanel, fileName: string): void {
    panel.webview.options = { enableCommandUris: [REOPEN_AS_TEXT_COMMAND] };
    const args = encodeURIComponent(JSON.stringify([document.uri.toString()]));
    panel.webview.html = errorPage('No board for this file', `No board is available for ${fileName}.`, [
      { label: 'Reopen as text', href: `command:${REOPEN_AS_TEXT_COMMAND}?${args}` },
    ]);
  }
}
