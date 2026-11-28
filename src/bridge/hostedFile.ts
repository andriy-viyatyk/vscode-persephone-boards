// The absolute path `persephone.getFilePath()` reports for the document a board edits (contract 9.10): only a real
// `file:` document has one. US-041 reuses this for the hosted-document read/watch exception, so the two cannot disagree.
// No `vscode` import.

export function hostedFilePath(uri: { scheme: string; fsPath: string }): string | undefined {
  return uri.scheme === 'file' && uri.fsPath !== '' ? uri.fsPath : undefined;
}
