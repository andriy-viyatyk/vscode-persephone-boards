// One job: `WorkspacePort` over `vscode.workspace` (folders, trust, `findFiles`, `files.exclude`).
import * as vscode from 'vscode';
import type { FindRequest, WorkspaceData, WorkspacePort } from '../nodes/workspaceNode';
import { workspacePathOf } from './targetResolver';

export function createVsCodeWorkspacePort(): WorkspacePort {
  return {
    info: () => {
      const data: WorkspaceData = {
        folders: (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
          index: folder.index,
          name: folder.name,
          path: folder.uri.scheme === 'file' ? folder.uri.fsPath : folder.uri.toString(),
          uri: folder.uri.toString(),
        })),
        trusted: vscode.workspace.isTrusted,
      };
      if (vscode.workspace.name !== undefined) {
        data.name = vscode.workspace.name;
      }
      const file = vscode.workspace.workspaceFile;
      if (file) {
        data.workspaceFile = { value: file.scheme === 'file' ? file.fsPath : file.toString(), untitled: file.scheme === 'untitled' };
      }
      if (vscode.env.remoteName !== undefined) {
        data.remote = vscode.env.remoteName;
      }
      return data;
    },

    filesExclude: () => {
      const exclude = vscode.workspace.getConfiguration('files').get<Record<string, unknown>>('exclude') ?? {};
      return Object.entries(exclude)
        .filter(([, value]) => value === true)
        .map(([glob]) => glob);
    },

    find: async (request: FindRequest) => {
      const folder = request.folder === undefined ? undefined : vscode.workspace.workspaceFolders?.find((candidate) => candidate.name === request.folder);
      const include: vscode.GlobPattern = folder ? new vscode.RelativePattern(folder, request.glob) : request.glob;
      const source = new vscode.CancellationTokenSource();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        source.cancel();
      }, request.timeoutMs);
      try {
        const uris = await vscode.workspace.findFiles(include, request.exclude, request.maxResults, source.token);
        if (timedOut) {
          throw new Error('search timed out, narrow the glob');
        }
        return uris.map((uri) => workspacePathOf(uri)).filter((path): path is string => path !== undefined);
      } finally {
        clearTimeout(timer);
        source.dispose();
      }
    },
  };
}
