// The VS Code event source behind `PathWatchHub`: `createFileSystemWatcher` over a `RelativePattern`.
import * as vscode from 'vscode';
import type { ChangeKind } from '../fs/watchBatcher';
import type { WatcherSource } from './pathWatchHub';

export function createVsCodeWatcherSource(): WatcherSource {
  return {
    watch(folder, recursive, onEvent) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), recursive ? '**' : '*'));
      const forward = (kind: ChangeKind) => (uri: vscode.Uri) => onEvent(uri.fsPath, kind);
      const subscriptions = [watcher.onDidCreate(forward('created')), watcher.onDidChange(forward('changed')), watcher.onDidDelete(forward('deleted'))];
      return { dispose: () => vscode.Disposable.from(watcher, ...subscriptions).dispose() };
    },
  };
}
