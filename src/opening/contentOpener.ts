// The VS Code side of `persephone.openContent`: a new untitled document with the content, shown in the text editor or,
// for `md-view`, in the Markdown preview. Resolves `document.uri.toString()`.
import * as vscode from 'vscode';
import type { ContentOpenerPort } from '../bridge/persephoneOpenMethods';
import { editorTarget, type OpenContentRequest } from './openContentRequest';

/** `title` made safe and unique among the open documents (` (2)`, ` (3)`). */
export function uniqueUntitledName(title: string, taken: ReadonlySet<string>): string {
  const base = title.replace(/[\\/]/g, '-');
  let name = base;
  for (let counter = 2; taken.has(name.toLowerCase()); counter += 1) {
    name = `${base} (${counter})`;
  }
  return name;
}

export class VsCodeContentOpener implements ContentOpenerPort {
  async open(request: OpenContentRequest): Promise<string> {
    const target = editorTarget(request.editor);
    const language = target === 'markdown' && !request.languageGiven ? 'markdown' : request.language;
    const taken = new Set(vscode.workspace.textDocuments.filter((document) => document.uri.scheme === 'untitled').map((document) => document.uri.path.toLowerCase()));
    const uri = vscode.Uri.from({ scheme: 'untitled', path: uniqueUntitledName(request.title, taken) });
    let document = await vscode.workspace.openTextDocument(uri);
    try {
      document = await vscode.languages.setTextDocumentLanguage(document, language);
    } catch {
      // an unknown language id never rejects
    }
    if (request.content !== '') {
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(0, 0), request.content);
      await vscode.workspace.applyEdit(edit);
    }
    await vscode.window.showTextDocument(document, { preview: false });
    if (target === 'markdown') {
      await vscode.commands.executeCommand('markdown.showPreview', document.uri);
    }
    return document.uri.toString();
  }
}
