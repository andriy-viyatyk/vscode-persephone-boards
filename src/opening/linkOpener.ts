// The VS Code side of `persephone.openRawLink`: opens a classified target (D5). Files open as documents (with a line and
// text selection when asked, or the Markdown preview for `md-view`), a `data:image/png` link goes through a temp file,
// external targets use `env.openExternal`, or Simple Browser for http(s) when the board has no `openExternal`.
import { randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import * as vscode from 'vscode';
import { coded } from '../files/fileErrors';
import { permissionDeniedMessage } from '../permissions/effectiveGrant';
import type { LinkOpenerPort } from '../bridge/persephoneOpenMethods';
import { editorTarget } from './openContentRequest';
import type { RawLinkOptions } from './rawLink';

const TEMP_FOLDER = 'persephone-boards-open';

/** Where `text` puts the selection: the first `highlightText` on or after `revealLine`, else the line start. */
export function selectionFor(lines: readonly string[], options: Pick<RawLinkOptions, 'revealLine' | 'highlightText'>): [number, number, number, number] | undefined {
  const startLine = options.revealLine !== undefined ? Math.min(options.revealLine - 1, Math.max(lines.length - 1, 0)) : 0;
  if (options.highlightText) {
    for (let line = startLine; line < lines.length; line += 1) {
      const column = lines[line].indexOf(options.highlightText);
      if (column >= 0) {
        return [line, column, line, column + options.highlightText.length];
      }
    }
  }
  return options.revealLine !== undefined ? [startLine, 0, startLine, 0] : undefined;
}

export class VsCodeLinkOpener implements LinkOpenerPort, vscode.Disposable {
  private tempFolder: string | undefined;

  async openPath(path: string, options: RawLinkOptions): Promise<void> {
    const uri = vscode.Uri.file(path);
    const wantsSelection = options.revealLine !== undefined || options.highlightText !== undefined;
    if (wantsSelection || editorTarget(options.editor ?? '') === 'markdown') {
      let document: vscode.TextDocument | undefined;
      try {
        document = await vscode.workspace.openTextDocument(uri);
      } catch {
        document = undefined; // e.g. a binary file: the plain open below
      }
      if (document) {
        if (options.editor === 'md-view' && document.languageId === 'markdown') {
          await vscode.commands.executeCommand('markdown.showPreview', uri);
          return;
        }
        const range = selectionFor(document.getText().split(/\r?\n/), options);
        await vscode.window.showTextDocument(document, {
          preview: false,
          ...(range ? { selection: new vscode.Range(range[0], range[1], range[2], range[3]) } : {}),
        });
        return;
      }
    }
    await vscode.commands.executeCommand('vscode.open', uri);
  }

  async openPng(base64: string): Promise<void> {
    const folder = (this.tempFolder ??= nodePath.join(nodeOs.tmpdir(), TEMP_FOLDER));
    await nodeFs.promises.mkdir(folder, { recursive: true });
    const file = nodePath.join(folder, `${randomUUID()}.png`);
    await nodeFs.promises.writeFile(file, Buffer.from(base64, 'base64'));
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
  }

  async openExternal(url: string): Promise<void> {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  async openInBrowser(url: string): Promise<void> {
    // Not gated on `getCommands()`: the built-in Simple Browser contributes `simpleBrowser.show` but registers it only when
    // it activates (its activation events are `onCommand:simpleBrowser.api.open`, `onOpenExternalUri:*`, ...), so the list
    // lacks it until Simple Browser has been used once. Executing activates it; a failure (disabled or missing) is the denial.
    try {
      await vscode.commands.executeCommand('simpleBrowser.show', url);
    } catch {
      throw coded('permission-denied', permissionDeniedMessage('openExternal'));
    }
  }

  dispose(): void {
    if (this.tempFolder) {
      try {
        nodeFs.rmSync(this.tempFolder, { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  }
}
