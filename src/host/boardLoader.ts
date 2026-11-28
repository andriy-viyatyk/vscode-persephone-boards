import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { PageRegistry } from '../debug/pageRegistry';
import type { LivePanelRegistry } from './livePanelRegistry';
import { boardOpenBlocker } from '../board/boardOpenability';
import { buildBoardDocument, errorPage, escapeHtml } from './boardHtml';
import type { BoardHostContext, BoardPanelHooks } from './boardPanelHooks';

/** Boards are mini-apps with in-memory DOM state; a hidden panel keeps it (US-005 decision). */
export const RETAIN_CONTEXT_WHEN_HIDDEN = true;
const decoder = new TextDecoder('utf-8');

export interface BoardPanelContext {
  extensionUri: vscode.Uri;
  hooks?: BoardPanelHooks;
  /** Live panels, so a permission change can reload the affected ones. */
  livePanels?: LivePanelRegistry;
  /** Live pages for the debug channel (US-027). */
  pages?: PageRegistry;
  log: { warn(message: string): void };
}

export function boardWebviewOptions(entry: BoardEntry, extensionUri: vscode.Uri): vscode.WebviewOptions {
  return {
    enableScripts: true,
    localResourceRoots: [entry.folder, vscode.Uri.joinPath(extensionUri, 'dist', 'webview')],
  };
}

export function boardIconFor(entry: BoardEntry, extensionUri: vscode.Uri): vscode.Uri {
  const icon = entry.iconUri;
  if (icon && /\.(svg|png)$/i.test(icon.path)) {
    return icon;
  }
  return vscode.Uri.joinPath(extensionUri, 'media', 'board.svg');
}

/** Reads `index.html` and returns the board document, or the error page. Never throws. */
export async function loadBoardHtml(
  webview: vscode.Webview,
  entry: BoardEntry,
  context: BoardPanelContext,
  host: BoardHostContext,
): Promise<{ html: string; ok: boolean; build: string }> {
  const blocker = boardOpenBlocker(entry);
  if (blocker) {
    return { html: errorPage('Cannot open board', blocker), ok: false, build: '' };
  }
  try {
    await context.hooks?.beforeLoad?.(entry, host);
  } catch (error) {
    context.log.warn(`Permission check failed for ${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const indexUri = vscode.Uri.joinPath(entry.folder, 'index.html');
  let text: string;
  try {
    text = decoder.decode(await vscode.workspace.fs.readFile(indexUri));
  } catch (error) {
    context.log.warn(`Cannot read ${indexUri.fsPath}: ${error instanceof Error ? error.message : String(error)}`);
    return { html: errorPage('Cannot load board', `index.html could not be read for "${entry.name}".`), ok: false, build: '' };
  }
  const build = randomBytes(8).toString('hex');
  const bootstrap = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview', 'bootstrap.js');
  const html = buildBoardDocument({
    html: text,
    cspSource: webview.cspSource,
    baseHref: webview.asWebviewUri(entry.folder).toString(),
    bootstrapSrc: webview.asWebviewUri(bootstrap).toString(),
    themeKind: context.hooks?.themeKind?.(),
    extra: [
      `<meta name="board-key" content="${escapeHtml(entry.key)}">`,
      `<meta name="board-id" content="${escapeHtml(entry.id)}">`,
      // Unique per build: VS Code ignores an assignment of identical html, and every build must restart the page.
      `<meta name="board-load" content="${build}">`,
      ...((await context.hooks?.headFragments?.(entry, host)) ?? []),
    ],
  });
  return { html, ok: true, build };
}
