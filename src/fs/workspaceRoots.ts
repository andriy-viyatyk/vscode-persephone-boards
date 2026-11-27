// The folders a scope can reach, from VS Code (an injectable seam so tests need no real workspace folder).
import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import type { FsRoot } from './boardPaths';

export interface FsRootsProvider {
  boardRoot(entry: BoardEntry): FsRoot;
  workspaceRoots(): readonly FsRoot[];
}

/** `fsPath` is set only for `file:` folders. */
export function rootFromUri(name: string, uri: vscode.Uri): FsRoot {
  return {
    name,
    uri: { scheme: uri.scheme, authority: uri.authority, path: uri.path },
    fsPath: uri.scheme === 'file' ? uri.fsPath : undefined,
  };
}

export function createWorkspaceRootsProvider(): FsRootsProvider {
  return {
    boardRoot: (entry) => rootFromUri('board', entry.folder),
    workspaceRoots: () => (vscode.workspace.workspaceFolders ?? []).map((folder) => rootFromUri(folder.name, folder.uri)),
  };
}
