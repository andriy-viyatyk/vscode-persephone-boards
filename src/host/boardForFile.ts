// One job: choose the board that edits a file: registry refresh, resolution by mask, the remembered choice or the quick
// pick of a tie. Shared by the text and the binary board editors. No webview work here.
import * as path from 'node:path';
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { BoardRegistry } from '../board/boardRegistry';
import { resolveBoardForFile, type EditorAssociations } from '../board/boardResolution';
import type { BoardEditorChoices } from './boardEditorChoices';

export type PickBoard = (candidates: readonly BoardEntry[], fileName: string) => Thenable<BoardEntry | undefined>;

export interface BoardForFileOptions {
  registry: Pick<BoardRegistry, 'list' | 'refresh'>;
  choices: BoardEditorChoices;
  /** Mask -> board id. */
  associations?: () => EditorAssociations;
  pickBoard: PickBoard;
}

/** `noMatch`: no board lists the file at all (as opposed to a tie that the user dismissed). */
export type BoardForFile = { kind: 'board'; entry: BoardEntry } | { kind: 'none'; noMatch: boolean };

export async function boardForFile(options: BoardForFileOptions, uri: vscode.Uri): Promise<BoardForFile> {
  const { registry, choices } = options;
  if (registry.list().length === 0) {
    await registry.refresh();
  }
  const fileName = path.posix.basename(uri.path);
  const isLocalFile = uri.scheme === 'file';
  const resolution = resolveBoardForFile({
    fileName,
    folder: isLocalFile ? path.dirname(uri.fsPath) : undefined,
    isLocalFile,
    entries: registry.list(),
    associations: options.associations?.() ?? {},
  });
  if (resolution.kind === 'board') {
    return { kind: 'board', entry: resolution.entry };
  }
  if (resolution.kind === 'choose') {
    const key = uri.toString();
    const remembered = choices.get(key);
    let entry = resolution.candidates.find((candidate) => candidate.id === remembered);
    if (!entry) {
      entry = await options.pickBoard(resolution.candidates, fileName);
      if (entry) {
        await choices.set(key, entry.id);
      }
    }
    return entry ? { kind: 'board', entry } : { kind: 'none', noMatch: false };
  }
  return { kind: 'none', noMatch: true };
}
